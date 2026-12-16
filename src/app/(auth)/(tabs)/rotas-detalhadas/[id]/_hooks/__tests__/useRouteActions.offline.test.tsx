/** Task 11: sem rede, iniciar e concluir a rota vão para a fila (ROUTING_START / ROUTING_COMPLETE) e a tela segue. */
import React from 'react';

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { useRouteActions } from '../useRouteActions';

const mockStartRouting = jest.fn();
const mockCompleteRouting = jest.fn();
let mockStartOpts: { onSuccess?: () => void; onError?: (e: unknown) => void } = {};
let mockCompleteOpts: { onSuccess?: () => void; onError?: (e: unknown) => void } = {};
jest.mock('@/domain/agility/routing/useCase', () => ({
    useStartRouting: (opts: typeof mockStartOpts) => {
        mockStartOpts = opts;
        return { startRouting: mockStartRouting, isLoading: false };
    },
    useCompleteRouting: (opts: typeof mockCompleteOpts) => {
        mockCompleteOpts = opts;
        return { completeRouting: mockCompleteRouting, isLoading: false };
    },
}));
const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));
const mockEnqueue = jest.fn();
jest.mock('@/services/offline/routeActions', () => ({ enqueueRouteAction: (...a: unknown[]) => mockEnqueue(...a) }));
jest.mock('@/services/outbox/useOutboxSync', () => ({ useOutboxOwner: () => 'tenant-1:driver-1' }));

const ERRO_DE_REDE = { success: false, error: { message: 'Sem conexão', code: 'AU-000' } };

describe('useRouteActions sem rede (Task 11)', () => {
    let client: QueryClient;
    let tree: TestRenderer.ReactTestRenderer;
    const onRouteStarted = jest.fn();
    const onRouteCompleted = jest.fn();
    let acoes: ReturnType<typeof useRouteActions>;

    beforeEach(() => {
        client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
        mockEnqueue.mockResolvedValue(undefined);
        function Probe() {
            acoes = useRouteActions('rota-1', { onRouteStarted, onRouteCompleted });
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

    it('offline, iniciar a rota: enfileira ROUTING_START e segue como em sucesso', async () => {
        onlineManager.setOnline(false);
        await act(async () => {
            acoes.startRoute();
        });

        expect(mockStartRouting).not.toHaveBeenCalled();
        expect(mockEnqueue).toHaveBeenCalledWith(client, { kind: 'ROUTING_START', routingId: 'rota-1', payload: {} }, 'tenant-1:driver-1');
        expect(onRouteStarted).toHaveBeenCalled();
    });

    it('online, iniciar falha por rede: enfileira, sem toast de erro', async () => {
        mockStartRouting.mockImplementation(() => mockStartOpts.onError?.(ERRO_DE_REDE));
        await act(async () => {
            acoes.startRoute();
        });

        expect(mockEnqueue).toHaveBeenCalledWith(client, expect.objectContaining({ kind: 'ROUTING_START' }), 'tenant-1:driver-1');
        expect(onRouteStarted).toHaveBeenCalled();
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('offline, concluir a rota: enfileira ROUTING_COMPLETE, fecha o popup e segue', async () => {
        onlineManager.setOnline(false);
        act(() => acoes.setPopupConcluirRota(true));
        await act(async () => {
            acoes.completeRoute();
        });

        expect(mockCompleteRouting).not.toHaveBeenCalled();
        expect(mockEnqueue).toHaveBeenCalledWith(client, { kind: 'ROUTING_COMPLETE', routingId: 'rota-1', payload: {} }, 'tenant-1:driver-1');
        expect(acoes.popupConcluirRota).toBe(false);
        expect(onRouteCompleted).toHaveBeenCalled();
    });

    it('online, concluir com recusa do servidor: não enfileira e mostra o toast de hoje', async () => {
        mockCompleteRouting.mockImplementation(() => mockCompleteOpts.onError?.({ success: false, error: { message: 'x' }, response: { status: 400 } }));
        await act(async () => {
            acoes.completeRoute();
        });

        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Não foi possível concluir a rota. Tente novamente.', type: 'error' });
    });
});
