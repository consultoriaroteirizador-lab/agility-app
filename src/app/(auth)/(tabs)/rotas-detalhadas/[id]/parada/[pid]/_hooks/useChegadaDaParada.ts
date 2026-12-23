import { useCallback } from 'react';

import type { ServiceResponse } from '@/domain/agility/service/dto';
import { useToastService } from '@/services/Toast/useToast';

import { resolveParadaAtendida, resolveTemEtapaPropriaAntesDoAtendimento } from '../../../_utils';
import type { StopStatus } from '../_types/stop.types';

import { useStopActions } from './useStopActions';

interface UseChegadaDaParadaParams {
  pedidosDaParada: ServiceResponse[];
  service: ServiceResponse | null | undefined;
  serviceId: string;
  routeId: string;
  stopStatus: StopStatus;
}

/**
 * Chegada da PARADA agrupada, no índice das notas da tela genérica
 * (`parada/[pid]/index.tsx`).
 */
export function useChegadaDaParada({ pedidosDaParada, service, serviceId, routeId, stopStatus }: UseChegadaDaParadaParams) {
  // ── Chegada da PARADA (Camada 3 — parada ≠ pedido) ────────────────────────
  // A parada está atendida quando QUALQUER nota já chegou (ou passou disso) —
  // mesma derivação que o `ParadaContext` usa para não pedir "Estou aqui" de
  // novo na nota 2. Enquanto falso, a tela troca a lista de notas pelo bloco de
  // chegada (ver ramo `isParadaAgrupada` da tela).
  const paradaAtendida = resolveParadaAtendida(pedidosDaParada);

  // A porta só é elegível para o bloco de chegada novo quando NENHUMA nota tem
  // uma etapa própria antes do atendimento (revisão do Task 2, ronda 2:
  // `resolveTemEtapaPropriaAntesDoAtendimento` — código de retirada em
  // PICKUP/TRANSFER OU conferência de equipamento em SERVICE). Deixar o dado
  // correto (a nota realmente em atendimento) NÃO é suficiente aqui: mesmo com
  // o cache certo, pular a etapa própria da nota seria o app decidindo por ela
  // algo que só a PRÓPRIA tela da nota sabe perguntar. Ver o comentário da
  // função (`_utils/paradaDisplay.ts`) para por que isto NÃO reusa
  // `resolveCodeRequirement`/`codeGate.ts` (regra mais ampla, não depende de
  // `confirmationCode` estar populado na lista da rota).
  const temEtapaPropriaAntesDoAtendimento = resolveTemEtapaPropriaAntesDoAtendimento(pedidosDaParada);

  // A porta só ganha o bloco de chegada novo quando TODAS as notas são
  // DELIVERY (sem etapa própria) E a parada ainda não foi atendida.
  const mostraBlocoDeChegada = !temEtapaPropriaAntesDoAtendimento && !paradaAtendida;

  // Ações de chegada amarradas ao REPRESENTANTE do grupo (`pedidosDaParada[0]`)
  // — é ele que registra a chegada na porta (§3 da spec: a 1ª nota entra em
  // atendimento na chegada; as demais, ao serem abertas — ver `useAbrirNotaDaParada`).
  // NÃO reusa o `useStopActions` da tela (ligado a `serviceId`, o pid da
  // navegação): hoje os dois sempre coincidem, porque a lista da rota navega
  // para cá com `parada.serviceId` = `grupo[0].id` (`mapGrupoToParada`) — mas se
  // o itinerário for reordenado entre o fetch e o toque, este hook continua
  // certo mesmo assim, e o custo de mais uma instância do hook é irrelevante
  // (mutations não disparam nada até serem chamadas).
  const representanteDaParada = pedidosDaParada[0] ?? service;
  const representanteId = representanteDaParada?.id ?? serviceId;
  const {
    handleStartService: handleStartServiceParada,
    handleStartAttendance: handleStartAttendanceParada,
    isStarting: isStartingParada,
    isStartingAttendance: isStartingAttendanceParada,
  } = useStopActions({
    serviceId: representanteId,
    routeId,
    serviceStatus: representanteDaParada?.status,
    isServiceInProgress: representanteDaParada?.isInProgress,
    serviceStartDate: representanteDaParada?.startDate ? String(representanteDaParada.startDate) : null,
  });

  const { showToast } = useToastService();
  // Mesmo gate de "uma parada por vez"/ordem que `EtapaInicial` respeita — o
  // bloqueio continua valendo ENTRE portas; dentro da mesma porta some assim
  // que a primeira nota chega (`stopStatus` já agrupa por vizinhança).
  const isStartBlockedParada = stopStatus.startBlockReason !== null;
  const isEnRouteParada =
    representanteDaParada?.isInProgress === true || representanteDaParada?.status === 'IN_PROGRESS';

  const handleGoToLocationParada = useCallback(() => {
    if (isStartBlockedParada) {
      showToast({ message: stopStatus.startBlockReason!, type: 'error' });
      return;
    }
    handleStartServiceParada();
  }, [isStartBlockedParada, stopStatus.startBlockReason, showToast, handleStartServiceParada]);

  const handleArrivedParada = useCallback(() => {
    if (isStartBlockedParada) {
      showToast({ message: stopStatus.startBlockReason!, type: 'error' });
      return;
    }
    // `handleStartAttendanceParada` devolve `Promise<boolean>` (sucesso vs
    // falha real, ex.: código de retirada inválido) — aqui não há wizard para
    // travar em caso de `false` (a tela troca de bloco sozinha quando
    // `paradaAtendida` virar true no refetch), então só descartamos a promise
    // explicitamente em vez de deixar uma promise solta sem tratamento.
    void handleStartAttendanceParada();
  }, [isStartBlockedParada, stopStatus.startBlockReason, showToast, handleStartAttendanceParada]);

  return {
    temEtapaPropriaAntesDoAtendimento,
    mostraBlocoDeChegada,
    representanteDaParada,
    isStartingParada,
    isStartingAttendanceParada,
    isStartBlockedParada,
    isEnRouteParada,
    handleGoToLocationParada,
    handleArrivedParada,
    showToast,
  };
}
