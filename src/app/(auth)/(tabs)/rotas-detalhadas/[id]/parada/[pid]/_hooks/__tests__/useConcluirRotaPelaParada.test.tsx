/**
 * Task 11: o "Concluir rota" da tela da parada. Sem rede (ou caiu por rede) vai para a fila (ROUTING_COMPLETE) e sai
 * para a lista como em sucesso; a saída nunca espera o refetch (sem rede ele pausaria).
 */
import React from 'react';

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { settleRouteAction, trackPendingRouteAction } from '@/services/offline/localProjection';

import { useConcluirRotaPelaParada } from '../useConcluirRotaPelaParada';

const mockCompleteRouting = jest.fn();
let mockOpts: { onSuccess?: () => Promise<void> | void; onError?: (e: unknown) => void } = {};
jest.mock('@/domain/agility/routing/useCase', () => ({
    useCompleteRouting: (opts: typeof mockOpts) => {
        mockOpts = opts;
        return { completeRouting: mockCompleteRouting, isLoading: false };
    },
}));
const mockReplace = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ replace: mockReplace }) }));
const mockOpenModal = jest.fn();
jest.mock('@/services/modalError/useModalErrorService', () => ({ useModalErrorService: () => ({ openModal: mockOpenModal }) }));
const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));
const mockEnqueue = jest.fn();
jest.mock('@/services/offline/routeActions', () => ({ enqueueRouteAction: (...a: unknown[]) => mockEnqueue(...a) }));
jest.mock('@/services/outbox/useOutboxSync', () => ({ useOutboxOwner: () => 'tenant-1:driver-1' }));

const ERRO_DE_REDE = { success: false, error: { message: 'Sem conexão', code: 'AU-000' } };

describe('useConcluirRotaPelaParada (Task 11)', () => {
    let client: QueryClient;
    let tree: TestRenderer.ReactTestRenderer;
    const onConcluida = jest.fn();
    let hook: ReturnType<typeof useConcluirRotaPelaParada>;

    beforeEach(() => {
        client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
        mockEnqueue.mockResolvedValue(undefined);
        function Probe() {
            hook = useConcluirRotaPelaParada('rota-1', onConcluida);
            return null;
        }
        act(() => {
            tree = TestRenderer.create(
                <QueryClientProvider client={client}>
                    <Probe />
                </QueryClientProvider>,
            );
        });
    });
    afterEach(() => {
        onlineManager.setOnline(true);
        act(() => tree.unmount());
        client.clear();
        jest.clearAllMocks();
    });

    it('offline: enfileira ROUTING_COMPLETE e sai para a lista', async () => {
        onlineManager.setOnline(false);
        await act(async () => {
            hook.concluirRota();
        });

        expect(mockCompleteRouting).not.toHaveBeenCalled();
        expect(mockEnqueue).toHaveBeenCalledWith(client, { kind: 'ROUTING_COMPLETE', routingId: 'rota-1', payload: {}, occurredAt: expect.any(String) }, 'tenant-1:driver-1');
        expect(onConcluida).toHaveBeenCalled();
        expect(mockReplace).toHaveBeenCalledWith('/(auth)/(tabs)');
    });

    it('online com a conclusão de uma parada ainda na fila: a rota vai para a fila atrás dela, sem chamar a API', async () => {
        trackPendingRouteAction(client, 'fila-1', { kind: 'SERVICE_COMPLETION', routingId: 'rota-1', serviceId: 's1' });
        try {
            await act(async () => {
                hook.concluirRota();
            });
            expect(mockCompleteRouting).not.toHaveBeenCalled();
            expect(mockEnqueue).toHaveBeenCalledWith(client, { kind: 'ROUTING_COMPLETE', routingId: 'rota-1', payload: {}, occurredAt: expect.any(String) }, 'tenant-1:driver-1');
            expect(mockReplace).toHaveBeenCalledWith('/(auth)/(tabs)');
        } finally {
            settleRouteAction(client, 'fila-1');
        }
    });

    it('online, cai por rede: enfileira e sai, sem modal de erro', async () => {
        mockCompleteRouting.mockImplementation(() => mockOpts.onError?.(ERRO_DE_REDE));
        await act(async () => {
            hook.concluirRota();
        });

        expect(mockEnqueue).toHaveBeenCalledWith(client, expect.objectContaining({ kind: 'ROUTING_COMPLETE' }), 'tenant-1:driver-1');
        expect(mockReplace).toHaveBeenCalledWith('/(auth)/(tabs)');
        expect(mockOpenModal).not.toHaveBeenCalled();
    });

    it('online, recusa do servidor: o modal de erro de hoje, sem fila', async () => {
        mockCompleteRouting.mockImplementation(() => mockOpts.onError?.({ success: false, error: { message: 'Há paradas pendentes' }, response: { status: 400 } }));
        await act(async () => {
            hook.concluirRota();
        });

        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(mockOpenModal).toHaveBeenCalledWith('Há paradas pendentes');
        expect(mockReplace).not.toHaveBeenCalled();
    });

    it('online, sucesso: sai sem esperar o refetch das rotas', async () => {
        jest.spyOn(client, 'invalidateQueries').mockReturnValue(new Promise<void>(() => undefined));
        await act(async () => {
            await mockOpts.onSuccess?.();
        });

        expect(mockReplace).toHaveBeenCalledWith('/(auth)/(tabs)');
    });
});
