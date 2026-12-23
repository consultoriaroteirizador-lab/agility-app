import { useCallback, type Dispatch, type SetStateAction } from 'react';

import type { useRouter } from 'expo-router';

import type { ServiceResponse } from '@/domain/agility/service/dto';

interface UseAcoesDaParadaUnicaParams {
  service: ServiceResponse | null | undefined;
  router: ReturnType<typeof useRouter>;
  routeId: string;
  serviceId: string;
  handleStartAttendance: () => unknown;
  setShowConcluirRotaModal: Dispatch<SetStateAction<boolean>>;
  concluirRota: () => void;
}

/** Ações do `StopActions` da vista de parada única da tela genérica (`parada/[pid]/index.tsx`). */
export function useAcoesDaParadaUnica({
  service,
  router,
  routeId,
  serviceId,
  handleStartAttendance,
  setShowConcluirRotaModal,
  concluirRota,
}: UseAcoesDaParadaUnicaParams) {
  // "Estou aqui" → inicia o ATENDIMENTO: PATCH /services/:id/start-attendance → IN_ATTENDANCE.
  // Aceito de qualquer estado pré-terminal (PENDING/ASSIGNED/IN_PROGRESS) — o motorista pode
  // ir direto ao cliente. Quando o refetch trouxer IN_ATTENDANCE, `hasArrivedAtLocation` flippa.
  const handleArrivedAtLocation = useCallback(() => {
    const alreadyAttending = service?.isInAttendance === true || service?.status === 'IN_ATTENDANCE';
    const isTerminal = service?.status === 'COMPLETED' || service?.status === 'CANCELED' || service?.status === 'FAILED';

    if (!alreadyAttending && !isTerminal) {
      handleStartAttendance();
    }
  }, [service, handleStartAttendance]);

  // Handle service completed navigation — usa o fluxo novo (service/) com checklist e
  // tratamento de requiresPayment. A rota legada dados-servico fica apenas como redirect.
  const handleServiceCompleted = useCallback(() => {
    router.push({
      pathname: '/rotas-detalhadas/[id]/parada/[pid]/service',
      params: { id: routeId, pid: serviceId },
    });
  }, [router, routeId, serviceId]);

  // Handle service not completed navigation
  const handleServiceNotCompleted = useCallback(() => {
    router.push({
      pathname: '/rotas-detalhadas/[id]/parada/[pid]/nao-realizado',
      params: { id: routeId, pid: serviceId },
    });
  }, [router, routeId, serviceId]);

  // Handle complete routing
  const handleCompleteRouting = useCallback(() => {
    setShowConcluirRotaModal(true);
  }, [setShowConcluirRotaModal]);

  // Confirm complete routing
  const confirmCompleteRouting = useCallback(() => {
    concluirRota();
  }, [concluirRota]);

  return {
    handleArrivedAtLocation,
    handleServiceCompleted,
    handleServiceNotCompleted,
    handleCompleteRouting,
    confirmCompleteRouting,
  };
}
