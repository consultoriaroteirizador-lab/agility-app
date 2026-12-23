import { useCallback } from 'react';

import type { QueryClient } from '@tanstack/react-query';
import type { useRouter } from 'expo-router';

import { erroDeRede } from '@/api/apiErrorMessage';
import type { ServiceResponse } from '@/domain/agility/service/dto';
import { useStartAttendance } from '@/domain/agility/service/useCase';
import { KEY_SERVICES } from '@/domain/queryKeys';
import { vaiParaAFila } from '@/services/offline/runOrQueue';
import { useQueueRouteAction } from '@/services/offline/useQueueRouteAction';
import type { useToastService } from '@/services/Toast/useToast';

import { resolveParadaAtendida, rotaDaNotaDe } from '../../../_utils';

interface UseAbrirNotaDaParadaParams {
  pedidosDaParada: ServiceResponse[];
  temEtapaPropriaAntesDoAtendimento: boolean;
  /** Tipo do pedido da navegação: só vale quando a nota não está na lista. */
  serviceType: ServiceResponse['serviceType'] | undefined;
  routeId: string;
  router: ReturnType<typeof useRouter>;
  queryClient: QueryClient;
  showToast: ReturnType<typeof useToastService>['showToast'];
}

/** `onOpen` do card do índice de notas da parada agrupada (`parada/[pid]/index.tsx`). */
export function useAbrirNotaDaParada({
  pedidosDaParada,
  temEtapaPropriaAntesDoAtendimento,
  serviceType,
  routeId,
  router,
  queryClient,
  showToast,
}: UseAbrirNotaDaParadaParams) {
  // `startAttendanceAsync` (não `startAttendance`/onSuccess-onError do hook) —
  // revisão do Task 2, ronda 3: a instância é compartilhada entre todas as
  // notas do índice, mas `mutateAsync` devolve uma PROMISE por chamada, então
  // `pid` fica capturado no closure de cada `.then()/.catch()` abaixo — sem
  // precisar de um ref pra "lembrar" de qual nota era (a versão anterior usava
  // um ref e o review encontrou a classe de corrida: 2º card tocado durante a
  // transição de navegação, ou voltar-e-tocar com a 1ª chamada ainda em voo,
  // atribuiria a invalidação à nota errada). `onSuccess`/`onError` do hook são
  // no-op de propósito: sem eles, `useMutationService` cai no comportamento
  // default (toast genérico de `data.message` no sucesso, MODAL de erro em
  // `handleError`) — o tratamento de verdade (idempotência + toast + qual pid
  // invalidar) mora no `.then()/.catch()` de cada chamada, não aqui.
  const { startAttendanceAsync: startAttendanceDaNotaAsync } = useStartAttendance({
    onSuccess: () => {},
    onError: () => {},
  });
  const queueRouteAction = useQueueRouteAction();

  // Só chama start-attendance quando a
  // nota AINDA NÃO está em atendimento (ou além) — reusa `resolveParadaAtendida`
  // (mesmo predicado testado do gate da tela, não uma checagem de status
  // escrita à mão de novo) — e quando o tipo NÃO tem etapa própria antes do
  // atendimento (`temEtapaPropriaAntesDoAtendimento`): PICKUP/TRANSFER exigem
  // código (o backend recusaria sem ele) e SERVICE precisa da conferência de
  // equipamento antes, nenhum dos dois perguntável por esta tela.
  return useCallback((pid: string) => {
    const pedido = pedidosDaParada.find((p) => p.id === pid);
    const podeIniciarAtendimentoPeloIndice =
      !!pedido && !temEtapaPropriaAntesDoAtendimento && !resolveParadaAtendida([pedido]);

    if (podeIniciarAtendimentoPeloIndice) {
      // Fire-and-forget e SEM esperar o GPS (revisão do Task 2, finding 4):
      // `getCurrentCoords` pode levar até ~15s somando os timeouts internos de
      // permissão + posição, e isso atrasaria o PRÓPRIO start-attendance — não
      // só a navegação (que já não esperava nada). A nota ficaria PENDING no
      // backend por mais tempo do que o necessário, e o motorista já estaria
      // na tela de conferência tirando fotos. Localização aqui é metadado
      // best-effort (de onde o motorista abriu a nota), não uma precondição —
      // por isso este disparo específico abre mão dela; o botão "Estou aqui"
      // explícito (chegada da porta) continua capturando via
      // `useStopActions`/`getCurrentCoords`.
      // Sem rede (ou caiu por rede): a chegada nesta nota vai para a fila com o mesmo corpo (vazio) e a
      // projeção local já a mostra em atendimento. Se nem a fila grava, o aviso de sempre.
      const toque = new Date().toISOString();
      const enfileirarChegadaDaNota = () =>
        queueRouteAction({ kind: 'SERVICE_ATTENDANCE', routingId: routeId, serviceId: pid, payload: {}, occurredAt: toque }).catch(() => {
          showToast({ message: 'Não foi possível registrar a chegada nesta nota. Tente novamente ao abri-la.', type: 'error' });
        });
      const chegada = vaiParaAFila(routeId)
        ? enfileirarChegadaDaNota()
        : startAttendanceDaNotaAsync({ id: pid }).catch((error: unknown) => {
          if (erroDeRede(error)) return enfileirarChegadaDaNota();
          throw error;
        });
      void chegada
        .then(() => {
          // Revisão do Task 2 (finding, ronda 2): invalidar SÓ a lista da rota
          // não bastava — `GET /services/:id` desta nota (o que
          // `entrega/index.tsx` lê via `useFindOneService`) tem cache próprio
          // (`staleTime` de 5min, sem refetch-on-focus — `src/app/_layout.tsx`)
          // e não é prefixo de `['services', 'routing', routeId]`, então
          // continuava servindo o status antigo (PENDING), deixando
          // `isServiceStarted` falso e o botão voltar inerte (`handleBack`
          // caía no `setEtapa(1)`, mesmo valor, sem re-render). Mesmo par de
          // chaves que `useStopActions.ts:69-70` invalida.
          void queryClient.invalidateQueries({ queryKey: [KEY_SERVICES, pid] });
          void queryClient.invalidateQueries({ queryKey: [KEY_SERVICES, 'routing', routeId] });
        })
        .catch((error: any) => {
          // Revisão do Task 2 (finding 4): sem tratamento de erro, uma rejeição
          // ficava invisível — a nota seguia PENDING enquanto o motorista
          // tirava fotos e colhia assinatura, e a falha só aparecia na hora de
          // concluir. Mesmo padrão de `useStopActions.ts` (idempotência tratada
          // como sucesso; qualquer outra falha mostra a mensagem do backend).
          const errorMessage = error?.error?.message || error?.message || '';
          if (errorMessage.includes('em atendimento') || errorMessage.includes('IN_ATTENDANCE')) {
            void queryClient.invalidateQueries({ queryKey: [KEY_SERVICES, pid] });
            void queryClient.invalidateQueries({ queryKey: [KEY_SERVICES, 'routing', routeId] });
            return;
          }
          showToast({
            message: errorMessage || 'Não foi possível registrar a chegada nesta nota. Tente novamente ao abri-la.',
            type: 'error',
          });
        });
    }

    router.push({
      // Cada nota abre o fluxo do PRÓPRIO tipo: o grupo pode misturar entrega e
      // serviço (mesmo sentido). O tipo da navegação só vale se a nota não está na lista.
      pathname: rotaDaNotaDe(pedidosDaParada, pid, serviceType),
      params: { id: routeId, pid },
    });
  }, [pedidosDaParada, temEtapaPropriaAntesDoAtendimento, serviceType, routeId, router, startAttendanceDaNotaAsync, queryClient, showToast, queueRouteAction]);
}
