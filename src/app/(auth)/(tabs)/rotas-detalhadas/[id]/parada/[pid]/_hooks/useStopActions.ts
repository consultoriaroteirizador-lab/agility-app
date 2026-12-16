import { useCallback, useEffect, useRef, useState } from 'react';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';

import { erroDeRede, mensagemDaApi } from '@/api/apiErrorMessage';
import { offlineCodeBlock, type CodeRequirement } from '@/domain/agility/service/codeGate';
import { ServiceStatus } from '@/domain/agility/service/dto/types';
import { startAttendanceBody } from '@/domain/agility/service/startAttendanceBody';
import {
    useStartService,
    useStartAttendance,
} from '@/domain/agility/service/useCase';
import { routeStopChangedKeys } from '@/domain/queryKeys';
import { getCurrentCoords } from '@/services/location/getCurrentCoords';
import { AINDA_ENVIANDO, esperarFilaDaRota, semInternet, vaiParaAFila } from '@/services/offline/runOrQueue';
import { useQueueRouteAction } from '@/services/offline/useQueueRouteAction';
import { useToastService } from '@/services/Toast/useToast';


interface UseStopActionsParams {
    serviceId: string;
    routeId: string;
    serviceStatus?: ServiceStatus;
    isServiceInProgress?: boolean;
    serviceStartDate?: string | null;
    onSuccess?: () => void;
    /**
     * O código de retirada desta parada (`resolveCodeRequirement(service, 'PICKUP')`). Só vale sem rede: decide se
     * o código digitado pode ir para a fila (o servidor não está lá para conferir).
     */
    pickupGate?: CodeRequirement;
}

/** Argumentos opcionais do gate de código de retirada (T4). */
export interface StartAttendanceArgs {
    pickupCode?: string;
    reasonCode?: string;
    reasonText?: string;
}

interface UseStopActionsReturn {
    handleStartService: () => void;
    handleGoToLocation: () => void;
    /**
     * Inicia o atendimento. Retorna `true` em sucesso (ou quando o serviço já
     * estava em atendimento — tratado como sucesso efetivo) e `false` quando a
     * mutation falhou de verdade (ex.: código de retirada inválido) — o chamador
     * NÃO deve avançar o wizard nesse caso.
     */
    handleStartAttendance: (args?: StartAttendanceArgs) => Promise<boolean>;
    handleMarkAsFailed: () => void;
    isStarting: boolean;
    isStartingAttendance: boolean;
}

/**
 * Hook to manage stop/service actions (start, attendance, fail)
 */
export const useStopActions = ({
    serviceId,
    routeId,
    serviceStatus,
    isServiceInProgress,
    serviceStartDate,
    onSuccess,
    pickupGate,
}: UseStopActionsParams): UseStopActionsReturn => {
    const router = useRouter();
    const queryClient = useQueryClient();
    const { showToast } = useToastService();
    const queueRouteAction = useQueueRouteAction();

    const invalidateQueries = useCallback(() => {
        // Dispara o refetch em background e NÃO aguarda: a UI desbloqueia na hora.
        // O React Query atualiza a tela do serviço e a lista da rota quando o refetch
        // retornar. Antes isso era awaited e travava o spinner até a rota inteira voltar.
        // Inclui o /map-data: ele também carrega o status das paradas (cor dos pinos
        // e a trava do "Cheguei no retorno") — ver `routeStopChangedKeys`.
        for (const queryKey of routeStopChangedKeys(routeId, serviceId)) {
            void queryClient.invalidateQueries({ queryKey });
        }
    }, [queryClient, serviceId, routeId]);

    // Loading "estendido": a mutation resolve rápido, mas o status só reflete na UI
    // após o refetch (pode levar alguns segundos). Sem isso, o botão volta a ficar
    // clicável nesse intervalo. Mantemos pendente do clique até o backend confirmar
    // o novo status (via prop serviceStatus que atualiza no refetch) ou erro.
    const [pendingStart, setPendingStart] = useState(false);
    const [pendingAttendance, setPendingAttendance] = useState(false);
    // Guard síncrono contra duplo-tap: o `pendingAttendance` em state é assíncrono
    // (entre o clique e o re-render que desabilita o botão, um 2º toque passaria),
    // e agora o payload carrega código/motivo, então um start-attendance duplicado é
    // mais consequente. O ref bloqueia imediatamente. (Mesmo padrão do finalizingRef.)
    const startingAttendanceRef = useRef(false);
    // A hora do toque no "Indo pra lá": se a chamada cair por rede (até 60 s depois), é a hora do fato na fila.
    const toqueInicio = useRef<string | undefined>(undefined);

    useEffect(() => {
        // Confirmou "a caminho" (ou já avançou) → limpa pendência do start.
        if (serviceStatus && serviceStatus !== ServiceStatus.PENDING && serviceStatus !== ServiceStatus.ASSIGNED) {
            setPendingStart(false);
        }
        // Confirmou "em atendimento" (ou terminal) → limpa pendência do atendimento.
        if (
            serviceStatus === ServiceStatus.IN_ATTENDANCE ||
            serviceStatus === ServiceStatus.COMPLETED ||
            serviceStatus === ServiceStatus.FAILED ||
            serviceStatus === ServiceStatus.CANCELED
        ) {
            setPendingAttendance(false);
        }
    }, [serviceStatus]);

    // Sem rede (ou a chamada caiu por rede): o "a caminho" vai para a fila e a tela segue como em sucesso; a
    // projeção local já mostra a parada a caminho. Se nem a fila grava, volta o botão e avisa.
    const enfileirarInicio = useCallback(async () => {
        try {
            await queueRouteAction({ kind: 'SERVICE_START', routingId: routeId, serviceId, payload: {}, occurredAt: toqueInicio.current });
            onSuccess?.();
        } catch (error) {
            setPendingStart(false);
            showToast({ message: mensagemDaApi(error, 'Não foi possível iniciar o serviço. Tente novamente.'), type: 'error' });
        }
    }, [queueRouteAction, routeId, serviceId, onSuccess, showToast]);

    const { startService, isLoading: isStarting } = useStartService({
        onSuccess: async () => {
            await invalidateQueries();
            onSuccess?.();
        },
        onError: (error: any) => {
            if (erroDeRede(error)) {
                void enfileirarInicio();
                return;
            }
            // If service was already started, treat as success and continue
            const errorMessage = error?.error?.message || error?.message || ''
            if (
                errorMessage.includes('already been started') ||
                errorMessage.includes('já foi iniciado') ||
                errorMessage.includes('already been') ||
                error?.error?.code === 'INTERNAL_ERROR'
            ) {
                console.log('[useStopActions] Service already started, continuing...')
                invalidateQueries();
                onSuccess?.()
                return
            }
            console.error('Error starting service:', error)
            setPendingStart(false)
            showToast({ message: 'Não foi possível iniciar o serviço. Tente novamente.', type: 'error' })
        },
    })

    const { startAttendanceAsync, isLoading: isStartingAttendance } = useStartAttendance({
        onSuccess: async () => {
            await invalidateQueries();
            onSuccess?.();
        },
        onError: (error: any) => {
            // Sem resposta do servidor: `handleStartAttendance` manda para a fila, sem toast de erro.
            if (erroDeRede(error)) return;
            // Se já estava em atendimento, trata como sucesso e segue
            const errorMessage = error?.error?.message || error?.message || ''
            if (
                errorMessage.includes('em atendimento') ||
                errorMessage.includes('IN_ATTENDANCE') ||
                error?.error?.code === 'INTERNAL_ERROR'
            ) {
                invalidateQueries();
                onSuccess?.()
                return
            }
            console.error('Error starting attendance:', error)
            setPendingAttendance(false)
            // Preferir a mensagem do backend (ex.: "Código de retirada inválido") para o
            // motorista distinguir código errado de falha de rede, em vez do genérico.
            showToast({ message: errorMessage || 'Não foi possível iniciar o atendimento. Tente novamente.', type: 'error' })
        },
    })

    const iniciar = useCallback(() => {
        toqueInicio.current = new Date().toISOString();
        setPendingStart(true);
        if (vaiParaAFila(routeId)) {
            void enfileirarInicio();
            return;
        }
        startService(serviceId);
    }, [startService, serviceId, routeId, enfileirarInicio]);

    const handleStartService = iniciar;

    const handleGoToLocation = useCallback(() => {
        // Check if service is already in progress
        if (
            isServiceInProgress === true ||
            serviceStatus === ServiceStatus.IN_PROGRESS ||
            serviceStartDate
        ) {
            invalidateQueries();
            return;
        }

        // Validate if status allows starting
        if (
            serviceStatus !== ServiceStatus.PENDING &&
            serviceStatus !== ServiceStatus.ASSIGNED
        ) {
            showToast({ message: `Não é possível iniciar o serviço. Status atual: ${serviceStatus || 'desconhecido'}`, type: 'error' });
            return;
        }

        iniciar();
    }, [
        isServiceInProgress,
        serviceStatus,
        serviceStartDate,
        iniciar,
        invalidateQueries,
        showToast,
    ]);

    const handleStartAttendance = useCallback(async (args?: StartAttendanceArgs): Promise<boolean> => {
        // Duplo-tap: se já há um start-attendance em voo, ignora o 2º toque.
        if (startingAttendanceRef.current) {
            return false;
        }
        startingAttendanceRef.current = true;
        // A hora do fato: o toque, antes do GPS (até ~15 s) e da chamada que pode cair por timeout.
        const occurredAt = new Date().toISOString();
        try {
            // Bloqueia só estados terminais; backend aceita PENDING/ASSIGNED/IN_PROGRESS → IN_ATTENDANCE.
            if (
                serviceStatus === ServiceStatus.COMPLETED ||
                serviceStatus === ServiceStatus.CANCELED ||
                serviceStatus === ServiceStatus.FAILED
            ) {
                showToast({ message: `Não é possível iniciar o atendimento. Status atual: ${serviceStatus}`, type: 'error' });
                return false;
            }
            // Já em atendimento → apenas garante refetch
            if (serviceStatus === ServiceStatus.IN_ATTENDANCE) {
                invalidateQueries();
                onSuccess?.();
                return true;
            }
            // Marca pendência ANTES de capturar GPS — o botão já entra em loading no clique,
            // mesmo durante a captura de localização (até alguns segundos).
            setPendingAttendance(true);
            // Captura a referência de GPS de onde o motorista iniciou o atendimento (best-effort).
            const location = await getCurrentCoords();

            // Sem rede (ou a chamada caiu por rede): a chegada vai para a fila com o mesmo corpo do
            // start-attendance e o wizard segue (`true`). O código digitado só vai se a empresa deixa
            // conferir sem rede e ele passa na conferência da forma; o motivo (bypass) segue liberado.
            const bloqueioDoCodigo = () =>
                args?.pickupCode && pickupGate ? offlineCodeBlock(pickupGate, args.pickupCode) : null;
            const enfileirarChegada = async (): Promise<boolean> => {
                const bloqueio = bloqueioDoCodigo();
                if (bloqueio) {
                    setPendingAttendance(false);
                    showToast({ message: bloqueio, type: 'error' });
                    return false;
                }
                try {
                    await queueRouteAction({
                        kind: 'SERVICE_ATTENDANCE',
                        routingId: routeId,
                        serviceId,
                        payload: startAttendanceBody({ location, ...args }),
                        occurredAt,
                    });
                } catch (error) {
                    setPendingAttendance(false);
                    showToast({ message: mensagemDaApi(error, 'Não foi possível iniciar o atendimento. Tente novamente.'), type: 'error' });
                    return false;
                }
                onSuccess?.();
                return true;
            };

            // Com rede, a chegada só iria para a fila por causa de uma ação anterior desta rota, e o código digitado não
            // pode ir para a fila: pede o envio, espera a fila da rota e decide de novo. Vazia, segue online e o servidor
            // confere o código; ainda com item, avisa. Nunca vai por fora da fila (inverteria a ordem). Sem rede, o
            // aviso de sempre (em enfileirarChegada).
            if (vaiParaAFila(routeId) && !semInternet() && bloqueioDoCodigo()) {
                await esperarFilaDaRota(routeId);
                if (vaiParaAFila(routeId) && !semInternet()) {
                    setPendingAttendance(false);
                    showToast({ message: AINDA_ENVIANDO, type: 'error' });
                    return false;
                }
            }
            if (vaiParaAFila(routeId)) {
                return await enfileirarChegada();
            }
            try {
                await startAttendanceAsync({ id: serviceId, location, ...args });
                return true;
            } catch (error: any) {
                if (erroDeRede(error)) {
                    return await enfileirarChegada();
                }
                // Só "já em atendimento" é sucesso efetivo (idempotência). NÃO tratamos
                // INTERNAL_ERROR/500 como sucesso aqui: num gate de código, um erro genérico
                // do servidor durante a validação não pode fazer o wizard avançar sem que o
                // código tenha sido aceito. Qualquer outra falha (código inválido, 500, rede)
                // → retorna false e o chamador mantém o motorista na etapa atual.
                const errorMessage = error?.error?.message || error?.message || '';
                if (errorMessage.includes('em atendimento') || errorMessage.includes('IN_ATTENDANCE')) {
                    return true;
                }
                // Falha real (ex.: código de retirada inválido) — o onError já mostrou o toast
                // com a mensagem do backend. O chamador NÃO deve avançar o wizard.
                return false;
            }
        } finally {
            startingAttendanceRef.current = false;
        }
    }, [serviceStatus, startAttendanceAsync, serviceId, routeId, invalidateQueries, onSuccess, showToast, pickupGate, queueRouteAction]);

    // Quick-fail agora roteia pro picker de motivos do catálogo (tela insucesso) em
    // vez de disparar a mutation direto com FailureReason.OTHER hardcoded.
    const handleMarkAsFailed = useCallback(() => {
        router.push({
            pathname: '/rotas-detalhadas/[id]/parada/[pid]/insucesso',
            params: { id: routeId, pid: serviceId },
        });
    }, [router, routeId, serviceId]);

    return {
        handleStartService,
        handleGoToLocation,
        handleStartAttendance,
        handleMarkAsFailed,
        // Loading estendido: cobre do clique até o backend confirmar o novo status.
        isStarting: isStarting || pendingStart,
        isStartingAttendance: isStartingAttendance || pendingAttendance,
    };
};
