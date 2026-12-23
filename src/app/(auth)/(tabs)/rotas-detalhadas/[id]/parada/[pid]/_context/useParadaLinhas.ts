import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { QueryClient } from '@tanstack/react-query';

import type { ServiceLine } from '@/domain/agility/service/dto/response/service-line.response';
import { lineRoute, serviceLines } from '@/domain/agility/service/serviceLines';
import { serviceService } from '@/domain/agility/service/serviceService';
import { useCheckLine, type useFindOneService } from '@/domain/agility/service/useCase';
import { runOrQueue, uriNoAparelho } from '@/services/offline/runOrQueue';
import type { useQueueRouteAction } from '@/services/offline/useQueueRouteAction';
import { useToastService } from '@/services/Toast/useToast';

import { linesStateOf, runLineCheck, type LineCheckData, type LinesState } from '../_utils/lineCheckState';

import { fetchComCache } from './fetchComCache';

interface UseParadaLinhasParams {
  serviceId: string;
  rotaId: string;
  service: ReturnType<typeof useFindOneService>['service'];
  queryClient: QueryClient;
  queueRouteAction: ReturnType<typeof useQueueRouteAction>;
}

/**
 * Linhas da parada (itens do pedido ou equipamentos do SERVICE): busca, conferência otimista e os flags de check
 * concluído (entrega e retorno). `'use no memo'`: ver `useParadaServico`.
 */
export function useParadaLinhas({ serviceId, rotaId, service, queryClient, queueRouteAction }: UseParadaLinhasParams) {
  'use no memo';
  // Check de linha na rota da família (fase 3C): a falha volta pelo checkLineAsync e vira toast
  const { checkLineAsync } = useCheckLine();
  const { showToast } = useToastService();

  // Linhas da parada e a conferência delas
  const [linesState, setLinesState] = useState<LinesState>({
    lines: [],
    loading: false,
    allChecked: false,
  });

  // Check completed flag (itens de entrega)
  const [checkCompleted, setCheckCompleted] = useState(false);

  // Check completed flag (itens de retorno/devolução — direction=PICKUP)
  const [returnCheckCompleted, setReturnCheckCompleted] = useState(false);

  // As linhas que já vêm na resposta do serviço (evita chamada extra)
  const linhasDoServico = useMemo(() => serviceLines(service), [service]);
  // As linhas como o servidor as tem: a volta de um check que falha vai para elas, não para a tela.
  const confirmedLinesRef = useRef(new Map<string, ServiceLine>());
  // Nao limpar este mapa no reset por serviceId: na montagem os dois efeitos rodam no mesmo
  // commit e o reset, declarado depois, apagaria o que este acabou de preencher. As chaves sao
  // ids de linha (unicos entre servicos), entao sobra de outro servico e inofensiva.
  useEffect(() => {
    if (linhasDoServico && linhasDoServico.length > 0) {
      confirmedLinesRef.current = new Map(linhasDoServico.map((l) => [l.id, l]));
      setLinesState(linesStateOf(linhasDoServico));
    }
  }, [linhasDoServico]);

  // Linhas: busca e conferência
  // Marca o serviceId cujas linhas já foram buscadas (evita loop de fetch em
  // serviços sem linhas). Guardar o id já basta para a troca de parada; não ZERAR por serviceId: as telas chamam
  // `fetchLines` num efeito do filho, que roda antes do reset no provider, e o reset apagava a marca recém-posta
  // (a busca se repetia, na montagem e na troca de parada).
  const linesFetchedRef = useRef<string | null>(null);

  const fetchLines = useCallback(async () => {
    // O tipo decide a rota (`/items` ou `/materials`): sem o serviço carregado, não busca.
    if (!serviceId || !service) return;

    // Se já temos as linhas do serviço, não precisa buscar novamente
    if (linhasDoServico && linhasDoServico.length > 0) {
      confirmedLinesRef.current = new Map(linhasDoServico.map((l) => [l.id, l]));
      setLinesState(linesStateOf(linhasDoServico));
      return;
    }

    // Idempotente por serviceId: serviços SEM linhas retornam lista vazia, mantendo
    // lines.length === 0 — sem este guard, o useEffect que dispara o fetch
    // (condicionado a length===0) re-chamaria infinitamente, gerando storm de
    // requests e 429 (ThrottlerException). Tenta no máximo uma vez por serviceId.
    if (linesFetchedRef.current === serviceId) return;
    linesFetchedRef.current = serviceId;

    // Se não tem linhas no serviço, busca da API
    setLinesState(prev => ({ ...prev, loading: true }));

    try {
      // Mesma chave de `useGetServiceLines`: o cache é um só (e é o que o app lê sem rede).
      const response = await fetchComCache(
        queryClient,
        ['serviceLines', serviceId, lineRoute(service.serviceType)],
        () => serviceService.getLines(serviceId, service.serviceType),
      );
      if (response.success && response.result) {
        confirmedLinesRef.current = new Map(response.result.map((l) => [l.id, l]));
        setLinesState(linesStateOf(response.result));
      } else {
        setLinesState(prev => ({ ...prev, loading: false }));
      }
    } catch (error) {
      console.error('Error fetching lines:', error);
      setLinesState(prev => ({ ...prev, loading: false }));
      // Em ERRO (ex.: 429 transitório, rede), liberamos o guard após um backoff para
      // permitir nova tentativa — mas com atraso, para não reentrar em storm/throttle.
      // (Empty-success NÃO cai aqui: mantém marcado, evitando loop em serviços sem itens.)
      const sid = serviceId;
      setTimeout(() => {
        if (linesFetchedRef.current === sid) {
          linesFetchedRef.current = null;
        }
      }, 4000);
    }
  }, [serviceId, service, linhasDoServico, queryClient]);

  const checkLine = useCallback(async (lineId: string, data: LineCheckData): Promise<boolean> => {
    if (!serviceId) return false;
    const serviceType = service?.serviceType ?? null;

    // Sem rede (ou o check caiu por rede): vai para a fila com o corpo do check mais a linha e a família, e a
    // marcação fica como em sucesso (o mesmo remendo do cache). A foto ainda no aparelho sempre vai pela fila,
    // que a sobe antes de enviar: o PATCH online não sabe o que fazer com um arquivo local.
    const fotoNoAparelho = uriNoAparelho(data.photoProof) ? data.photoProof : undefined;
    // A hora do fato: o toque, não a de enfileirar (a chamada online pode cair por timeout).
    const occurredAt = new Date().toISOString();
    const enfileirar = () => {
      const { photoProof, ...semFoto } = data;
      return queueRouteAction({
        kind: 'LINE_CHECK',
        routingId: rotaId,
        serviceId,
        payload: { ...(fotoNoAparelho ? semFoto : { ...semFoto, ...(photoProof ? { photoProof } : {}) }), lineId, family: lineRoute(serviceType) },
        ...(fotoNoAparelho ? { localFiles: [{ field: 'photoProof' as const, uris: [fotoNoAparelho] }] } : {}),
        occurredAt,
      });
    };

    // Marca na hora e envia; na falha, desfaz só esta marcação e avisa por toast (fase 3C, C5).
    // Não espera a resposta: o modal de check fecha na hora, como antes.
    void runLineCheck({
      lineId,
      data,
      confirmed: () => confirmedLinesRef.current.get(lineId),
      onConfirmed: (line) => {
        confirmedLinesRef.current.set(lineId, line);
        // O cache lido sem rede (mesma chave de `useGetServiceLines`) acompanha o check; sem invalidar,
        // que pausaria offline. Só remenda a entrada que já existe, no formato cru da resposta.
        queryClient.setQueryData<{ result?: ServiceLine[] }>(
          ['serviceLines', serviceId, lineRoute(serviceType)],
          (old) => (old?.result ? { ...old, result: old.result.map((l) => (l.id === lineId ? line : l)) } : old),
        );
      },
      marker: new Date().toISOString(),
      update: setLinesState,
      send: () =>
        fotoNoAparelho ? enfileirar() : runOrQueue(() => checkLineAsync({ serviceId, serviceType, lineId, data }), enfileirar, rotaId),
      notifyError: (message) => showToast({ message, type: 'error' }),
    });

    return true;
  }, [serviceId, service?.serviceType, checkLineAsync, showToast, queryClient, queueRouteAction, rotaId]);

  // Função para marcar check como completo
  const completeCheck = useCallback(() => {
    setCheckCompleted(true);
  }, []);

  // Função para marcar o check de retorno como completo
  const completeReturnCheck = useCallback(() => {
    setReturnCheckCompleted(true);
  }, []);

  /** A parte do `resetState` do provider que cabe a este hook. */
  const resetLinhas = useCallback(() => {
    setCheckCompleted(false);
    setReturnCheckCompleted(false);
    setLinesState({
      lines: [],
      loading: false,
      allChecked: false,
    });
    confirmedLinesRef.current = new Map();
  }, []);

  return {
    linesState,
    fetchLines,
    checkLine,
    checkCompleted,
    setCheckCompleted,
    completeCheck,
    returnCheckCompleted,
    completeReturnCheck,
    resetLinhas,
  };
}
