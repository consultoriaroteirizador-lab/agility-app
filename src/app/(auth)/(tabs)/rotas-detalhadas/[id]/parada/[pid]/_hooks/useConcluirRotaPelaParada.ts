import { useCallback, useRef } from 'react';

import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';

import { erroDeRede, mensagemDaApi } from '@/api/apiErrorMessage';
import { useCompleteRouting } from '@/domain/agility/routing/useCase';
import { KEY_ROUTINGS } from '@/domain/queryKeys';
import { useModalErrorService } from '@/services/modalError/useModalErrorService';
import { vaiParaAFila } from '@/services/offline/runOrQueue';
import { useQueueRouteAction } from '@/services/offline/useQueueRouteAction';
import { useToastService } from '@/services/Toast/useToast';

/**
 * O "Concluir rota" da tela da parada. Online, o caminho de sempre (recusa do servidor no modal de erro). Sem rede,
 * ou quando a chamada cai por rede, vai para a fila (`ROUTING_COMPLETE`) e sai para a lista como em sucesso.
 * A saída nunca espera o refetch das rotas: sem rede ele pausaria e a tela travaria.
 */
export function useConcluirRotaPelaParada(routeId: string, onConcluida: () => void) {
    const queryClient = useQueryClient();
    const router = useRouter();
    const { openModal } = useModalErrorService();
    const { showToast } = useToastService();
    const queueRouteAction = useQueueRouteAction();

    const sair = useCallback(() => {
        onConcluida();
        // Invalidar queries de rotas para recarregar a lista na tela principal
        void queryClient.invalidateQueries({ queryKey: [KEY_ROUTINGS] });
        router.replace('/(auth)/(tabs)');
    }, [onConcluida, queryClient, router]);

    // A hora do toque: se a chamada cair por rede (até 60 s depois), é a hora do fato na fila.
    const toque = useRef<string | undefined>(undefined);

    const enfileirar = useCallback(async () => {
        try {
            await queueRouteAction({ kind: 'ROUTING_COMPLETE', routingId: routeId, payload: {}, occurredAt: toque.current });
        } catch (error) {
            showToast({ message: mensagemDaApi(error, 'Não foi possível concluir a rota. Tente novamente.'), type: 'error' });
            return;
        }
        sair();
    }, [queueRouteAction, routeId, showToast, sair]);

    const { completeRouting, isLoading } = useCompleteRouting({
        onSuccess: sair,
        onError: (error) => {
            if (erroDeRede(error)) {
                void enfileirar();
                return;
            }
            // O mesmo modal que o `useMutationService` abria sem `onError`.
            openModal(error?.error?.message ?? 'Houve um erro desconhecido');
        },
    });

    const concluirRota = useCallback(() => {
        toque.current = new Date().toISOString();
        if (vaiParaAFila(routeId)) {
            void enfileirar();
            return;
        }
        completeRouting(routeId);
    }, [enfileirar, completeRouting, routeId]);

    return { concluirRota, isConcluindo: isLoading };
}
