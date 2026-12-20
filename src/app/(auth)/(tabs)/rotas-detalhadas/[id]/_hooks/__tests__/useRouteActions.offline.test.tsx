/** Task 11: sem rede, iniciar e concluir a rota vão para a fila (ROUTING_START / ROUTING_COMPLETE) e a tela segue. */
import React from 'react';

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { settleRouteAction, trackPendingRouteAction } from '@/services/offline/localProjection';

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
        expect(mockEnqueue).toHaveBeenCalledWith(client, { kind: 'ROUTING_START', routingId: 'rota-1', payload: {}, occurredAt: expect.any(String) }, 'tenant-1:driver-1');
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
        expect(mockEnqueue).toHaveBeenCalledWith(client, { kind: 'ROUTING_COMPLETE', routingId: 'rota-1', payload: {}, occurredAt: expect.any(String) }, 'tenant-1:driver-1');
        expect(acoes.popupConcluirRota).toBe(false);
        expect(onRouteCompleted).toHaveBeenCalled();
    });

    it('online com uma ação desta rota ainda na fila: concluir vai para a fila atrás dela, sem chamar a API', async () => {
        trackPendingRouteAction(client, 'fila-1', { kind: 'SERVICE_COMPLETION', routingId: 'rota-1', serviceId: 's1' });
        try {
            await act(async () => {
                acoes.completeRoute();
            });
            expect(mockCompleteRouting).not.toHaveBeenCalled();
            expect(mockEnqueue).toHaveBeenCalledWith(client, { kind: 'ROUTING_COMPLETE', routingId: 'rota-1', payload: {}, occurredAt: expect.any(String) }, 'tenant-1:driver-1');
            expect(onRouteCompleted).toHaveBeenCalled();
        } finally {
            settleRouteAction(client, 'fila-1');
        }
    });

    it('online com uma ação desta rota ainda na fila: iniciar também vai para a fila', async () => {
        trackPendingRouteAction(client, 'fila-1', { kind: 'FORM_ANSWER', routingId: 'rota-1' });
        try {
            await act(async () => {
                acoes.startRoute();
            });
            expect(mockStartRouting).not.toHaveBeenCalled();
            expect(mockEnqueue).toHaveBeenCalledWith(client, expect.objectContaining({ kind: 'ROUTING_START' }), 'tenant-1:driver-1');
        } finally {
            settleRouteAction(client, 'fila-1');
        }
    });

    it('online com ação de OUTRA rota na fila: concluir chama a API como hoje', async () => {
        trackPendingRouteAction(client, 'fila-1', { kind: 'SERVICE_COMPLETION', routingId: 'rota-2', serviceId: 's9' });
        try {
            await act(async () => {
                acoes.completeRoute();
            });
            expect(mockCompleteRouting).toHaveBeenCalledWith('rota-1');
            expect(mockEnqueue).not.toHaveBeenCalled();
        } finally {
            settleRouteAction(client, 'fila-1');
        }
    });

    it('online, concluir cai por rede depois do timeout: a hora do fato é a do toque, não a de enfileirar', async () => {
        jest.useFakeTimers({ now: new Date('2026-12-16T12:00:00.000Z') });
        try {
            mockCompleteRouting.mockImplementation(() => undefined);
            await act(async () => {
                acoes.completeRoute();
            });
            jest.setSystemTime(new Date('2026-12-16T12:01:00.000Z'));
            await act(async () => {
                mockCompleteOpts.onError?.(ERRO_DE_REDE);
            });
            expect(mockEnqueue).toHaveBeenCalledWith(
                client,
                expect.objectContaining({ kind: 'ROUTING_COMPLETE', occurredAt: '2026-12-16T12:00:00.000Z' }),
                'tenant-1:driver-1',
            );
        } finally {
            jest.useRealTimers();
        }
    });

    it('online, concluir com recusa do servidor: não enfileira e o toast mostra o motivo do servidor', async () => {
        const recusa = { success: false, error: { message: 'Finalize as paradas da rota antes de concluí-la.' }, response: { status: 409 } };
        mockCompleteRouting.mockImplementation(() => mockCompleteOpts.onError?.(recusa));
        await act(async () => {
            acoes.completeRoute();
        });

        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Finalize as paradas da rota antes de concluí-la.', type: 'error' });
    });

    it('online, concluir com recusa do servidor: fecha o popup para o motorista ler o motivo no toast', async () => {
        const recusa = { success: false, error: { message: 'Finalize as paradas da rota antes de concluí-la.' }, response: { status: 409 } };
        mockCompleteRouting.mockImplementation(() => mockCompleteOpts.onError?.(recusa));
        act(() => acoes.setPopupConcluirRota(true));
        await act(async () => {
            acoes.completeRoute();
        });

        expect(acoes.popupConcluirRota).toBe(false);
        expect(onRouteCompleted).not.toHaveBeenCalled();
    });

    it('concluir sem rede e a fila falha ao gravar: fecha o popup e mostra o erro', async () => {
        onlineManager.setOnline(false);
        mockEnqueue.mockRejectedValueOnce(new Error('disco cheio'));
        act(() => acoes.setPopupConcluirRota(true));
        await act(async () => {
            acoes.completeRoute();
        });

        expect(acoes.popupConcluirRota).toBe(false);
        expect(onRouteCompleted).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    });

    it('online, concluir com erro sem mensagem: mantém o texto genérico', async () => {
        mockCompleteRouting.mockImplementation(() => mockCompleteOpts.onError?.({ success: false, response: { status: 400 } }));
        await act(async () => {
            acoes.completeRoute();
        });

        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Não foi possível concluir a rota. Tente novamente.', type: 'error' });
    });
});
