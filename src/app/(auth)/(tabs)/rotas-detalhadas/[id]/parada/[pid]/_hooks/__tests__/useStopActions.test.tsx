/**
 * `useStopActions` só inicia parada e atendimento: nenhum dos dois conclui nada, então não
 * invalidam o dinheiro. A conclusão mora em `useServiceCompletion` (completion-details), o
 * único caminho que leva o valor recebido (F5b, R8).
 */
import React from 'react';

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { KEY_FINANCE, KEY_WALLET } from '@/domain/queryKeys';
import { settleRouteAction, trackPendingRouteAction } from '@/services/offline/localProjection';
import { subscribeOutboxDrainRequests } from '@/services/outbox/outboxEvents';

import { useStopActions, type StartAttendanceArgs } from '../useStopActions';

const mockRouter = { push: jest.fn(), back: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));

const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));

jest.mock('@/services/location/getCurrentCoords', () => ({ getCurrentCoords: jest.fn().mockResolvedValue(undefined) }));

let startSuccess: (() => void) | undefined;
let attendanceSuccess: (() => void) | undefined;
let startError: ((e: unknown) => void) | undefined;
let attendanceError: ((e: unknown) => void) | undefined;
const mockStartService = jest.fn();
const mockStartAttendanceAsync = jest.fn();

jest.mock('@/domain/agility/service/useCase', () => ({
    useStartService: (options?: { onSuccess?: () => void; onError?: (e: unknown) => void }) => {
        startSuccess = options?.onSuccess;
        startError = options?.onError;
        return { startService: mockStartService, isLoading: false };
    },
    useStartAttendance: (options?: { onSuccess?: () => void; onError?: (e: unknown) => void }) => {
        attendanceSuccess = options?.onSuccess;
        attendanceError = options?.onError;
        return { startAttendanceAsync: mockStartAttendanceAsync, isLoading: false };
    },
}));

const mockEnqueue = jest.fn();
jest.mock('@/services/offline/routeActions', () => ({ enqueueRouteAction: (...a: unknown[]) => mockEnqueue(...a) }));
jest.mock('@/services/outbox/useOutboxSync', () => ({ useOutboxOwner: () => 'tenant-1:driver-1' }));

function montar(queryClient: QueryClient) {
    let tree!: TestRenderer.ReactTestRenderer;
    function Probe() {
        useStopActions({ serviceId: 'service-1', routeId: 'rota-1' });
        return null;
    }
    act(() => {
        tree = TestRenderer.create(
            <QueryClientProvider client={queryClient}>
                <Probe />
            </QueryClientProvider>,
        );
    });
    return tree;
}

function seedMoneyCache(queryClient: QueryClient) {
    queryClient.setQueryData([KEY_WALLET, 'balance'], {});
    queryClient.setQueryData([KEY_FINANCE, 'payments', 'infinite', { startDate: '2026-09-01' }], {});
}

const isMoneyInvalidated = (queryClient: QueryClient) =>
    queryClient.getQueryState([KEY_WALLET, 'balance'])?.isInvalidated === true &&
    queryClient.getQueryState([KEY_FINANCE, 'payments', 'infinite', { startDate: '2026-09-01' }])?.isInvalidated === true;

describe('useStopActions — invalidação de dinheiro (Task F5)', () => {
    afterEach(() => {
        startSuccess = undefined;
        attendanceSuccess = undefined;
        jest.clearAllMocks();
    });

    // O controle positivo da conclusão (invalida carteira e financeiro) vive em
    // `useServiceCompletion.test.tsx`; aqui só se prova que iniciar não invalida.
    it('start service concluído (NÃO é conclusão de parada): não invalida dinheiro', async () => {
        const queryClient = new QueryClient();
        seedMoneyCache(queryClient);
        const tree = montar(queryClient);

        await act(async () => {
            await startSuccess?.();
        });

        expect(isMoneyInvalidated(queryClient)).toBe(false);

        act(() => tree.unmount());
        queryClient.clear();
    });

    it('start attendance concluído (NÃO é conclusão de parada): não invalida dinheiro', async () => {
        const queryClient = new QueryClient();
        seedMoneyCache(queryClient);
        const tree = montar(queryClient);

        await act(async () => {
            await attendanceSuccess?.();
        });

        expect(isMoneyInvalidated(queryClient)).toBe(false);

        act(() => tree.unmount());
        queryClient.clear();
    });
});

const ERRO_DE_REDE = { success: false, error: { message: 'Sem conexão', code: 'AU-000' } };
const ERRO_400 = { success: false, error: { message: 'Código de retirada inválido', code: 'BAD' }, response: { status: 400 } };
const SERVICE_UPDATED_AT = '2026-12-16T10:00:00.000Z';

type Gate = { required: boolean; allowBypass: boolean; allowOfflineCheck: boolean };

function montarAcoes(queryClient: QueryClient, pickupGate?: Gate) {
    const onSuccess = jest.fn();
    const ref: { current?: ReturnType<typeof useStopActions> } = {};
    function Probe() {
        ref.current = useStopActions({
            serviceId: 'service-1',
            routeId: 'rota-1',
            serviceStatus: 'IN_PROGRESS' as never,
            onSuccess,
            pickupGate,
        });
        return null;
    }
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <QueryClientProvider client={queryClient}>
                <Probe />
            </QueryClientProvider>,
        );
    });
    return { tree, onSuccess, actions: () => ref.current! };
}

async function chegar(actions: () => ReturnType<typeof useStopActions>, args?: StartAttendanceArgs) {
    let ok: boolean | undefined;
    await act(async () => {
        ok = await actions().handleStartAttendance(args);
    });
    return ok;
}

describe('useStopActions — sem internet a ação vai para a fila (Task 11)', () => {
    let queryClient: QueryClient;

    beforeEach(() => {
        queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
        queryClient.setQueryData(['services', 'service-1'], { result: { id: 'service-1', status: 'IN_PROGRESS', updatedAt: SERVICE_UPDATED_AT } });
        mockEnqueue.mockResolvedValue(undefined);
    });

    afterEach(() => {
        onlineManager.setOnline(true);
        queryClient.clear();
        jest.clearAllMocks();
    });

    it('offline, "Estou aqui" com código: enfileira SERVICE_ATTENDANCE com o código, sem chamar a API, e segue', async () => {
        onlineManager.setOnline(false);
        const { tree, onSuccess, actions } = montarAcoes(queryClient);

        const ok = await chegar(actions, { pickupCode: '1234' });

        expect(ok).toBe(true);
        expect(mockStartAttendanceAsync).not.toHaveBeenCalled();
        expect(mockEnqueue).toHaveBeenCalledWith(
            queryClient,
            {
                kind: 'SERVICE_ATTENDANCE',
                routingId: 'rota-1',
                serviceId: 'service-1',
                baseUpdatedAt: SERVICE_UPDATED_AT,
                payload: { pickupCode: '1234' },
                occurredAt: expect.any(String),
            },
            'tenant-1:driver-1',
        );
        expect(onSuccess).toHaveBeenCalled();
        expect(mockShowToast).not.toHaveBeenCalled();
        act(() => tree.unmount());
    });

    it('online, mas a chamada falha por rede: o erro não vira toast, enfileira e devolve true', async () => {
        mockStartAttendanceAsync.mockImplementation(async () => {
            attendanceError?.(ERRO_DE_REDE);
            throw ERRO_DE_REDE;
        });
        const { tree, actions } = montarAcoes(queryClient);

        const ok = await chegar(actions, { pickupCode: '57240' });

        expect(ok).toBe(true);
        expect(mockStartAttendanceAsync).toHaveBeenCalledTimes(1);
        expect(mockEnqueue).toHaveBeenCalledWith(
            queryClient,
            expect.objectContaining({ kind: 'SERVICE_ATTENDANCE', payload: { pickupCode: '57240' } }),
            'tenant-1:driver-1',
        );
        expect(mockShowToast).not.toHaveBeenCalled();
        act(() => tree.unmount());
    });

    it('"Estou aqui" que cai por rede depois do timeout: a hora do fato é a do toque', async () => {
        jest.useFakeTimers({ now: new Date('2026-12-16T12:00:00.000Z'), doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask', 'setInterval'] });
        try {
            mockStartAttendanceAsync.mockImplementation(async () => {
                jest.setSystemTime(new Date('2026-12-16T12:01:00.000Z'));
                attendanceError?.(ERRO_DE_REDE);
                throw ERRO_DE_REDE;
            });
            const { tree, actions } = montarAcoes(queryClient);
            await chegar(actions, { reasonCode: 'CLIENTE_AUSENTE' });
            expect(mockEnqueue).toHaveBeenCalledWith(
                queryClient,
                expect.objectContaining({ kind: 'SERVICE_ATTENDANCE', occurredAt: '2026-12-16T12:00:00.000Z' }),
                'tenant-1:driver-1',
            );
            act(() => tree.unmount());
        } finally {
            jest.useRealTimers();
        }
    });

    it('online, recusa do servidor (4xx): não enfileira e devolve false, com o toast de hoje', async () => {
        mockStartAttendanceAsync.mockImplementation(async () => {
            attendanceError?.(ERRO_400);
            throw ERRO_400;
        });
        const { tree, actions } = montarAcoes(queryClient);

        const ok = await chegar(actions, { pickupCode: '57240' });

        expect(ok).toBe(false);
        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Código de retirada inválido', type: 'error' });
        act(() => tree.unmount());
    });

    it('conferência offline desligada: a chegada com código fica bloqueada sem rede', async () => {
        onlineManager.setOnline(false);
        const { tree, onSuccess, actions } = montarAcoes(queryClient, { required: true, allowBypass: true, allowOfflineCheck: false });

        const ok = await chegar(actions, { pickupCode: '57240' });

        expect(ok).toBe(false);
        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(onSuccess).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Esta parada exige conexão para conferir o código.', type: 'error' });
        act(() => tree.unmount());
    });

    it('conferência offline desligada: o motivo (bypass) segue liberado sem rede', async () => {
        onlineManager.setOnline(false);
        const { tree, actions } = montarAcoes(queryClient, { required: true, allowBypass: true, allowOfflineCheck: false });

        const ok = await chegar(actions, { reasonCode: 'CLIENTE_AUSENTE' });

        expect(ok).toBe(true);
        expect(mockEnqueue).toHaveBeenCalledWith(
            queryClient,
            expect.objectContaining({ kind: 'SERVICE_ATTENDANCE', payload: { reasonCode: 'CLIENTE_AUSENTE' } }),
            'tenant-1:driver-1',
        );
        act(() => tree.unmount());
    });

    it('a fila não grava (disco cheio): não avança e avisa', async () => {
        onlineManager.setOnline(false);
        mockEnqueue.mockRejectedValue(new Error('disco cheio'));
        const { tree, onSuccess, actions } = montarAcoes(queryClient);

        const ok = await chegar(actions);

        expect(ok).toBe(false);
        expect(onSuccess).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
        act(() => tree.unmount());
    });

    it('offline, "Indo pra lá": enfileira SERVICE_START sem chamar a API', async () => {
        onlineManager.setOnline(false);
        const { tree, onSuccess, actions } = montarAcoes(queryClient);

        await act(async () => {
            actions().handleStartService();
        });

        expect(mockStartService).not.toHaveBeenCalled();
        expect(mockEnqueue).toHaveBeenCalledWith(
            queryClient,
            { kind: 'SERVICE_START', routingId: 'rota-1', serviceId: 'service-1', baseUpdatedAt: SERVICE_UPDATED_AT, payload: {}, occurredAt: expect.any(String) },
            'tenant-1:driver-1',
        );
        expect(onSuccess).toHaveBeenCalled();
        act(() => tree.unmount());
    });

    it('online com ação anterior desta rota na fila: "Estou aqui" vai para a fila atrás dela, sem chamar a API', async () => {
        trackPendingRouteAction(queryClient, 'fila-1', { kind: 'SERVICE_COMPLETION', routingId: 'rota-1', serviceId: 'service-0' });
        try {
            const { tree, onSuccess, actions } = montarAcoes(queryClient);
            const ok = await chegar(actions, { reasonCode: 'CLIENTE_AUSENTE' });
            expect(ok).toBe(true);
            expect(mockStartAttendanceAsync).not.toHaveBeenCalled();
            expect(mockEnqueue).toHaveBeenCalledWith(
                queryClient,
                expect.objectContaining({ kind: 'SERVICE_ATTENDANCE', routingId: 'rota-1', serviceId: 'service-1' }),
                'tenant-1:driver-1',
            );
            expect(onSuccess).toHaveBeenCalled();
            act(() => tree.unmount());
        } finally {
            settleRouteAction(queryClient, 'fila-1');
        }
    });

    it('online, código que só o servidor confere e ação anterior desta rota na fila: pede o envio, a fila esvazia e a chegada vai online', async () => {
        trackPendingRouteAction(queryClient, 'fila-1', { kind: 'SERVICE_COMPLETION', routingId: 'rota-1', serviceId: 'service-0' });
        mockStartAttendanceAsync.mockResolvedValue({});
        const drenagem = jest.fn(() => settleRouteAction(queryClient, 'fila-1'));
        const parar = subscribeOutboxDrainRequests(drenagem);
        try {
            const { tree, onSuccess, actions } = montarAcoes(queryClient, { required: true, allowBypass: true, allowOfflineCheck: false });
            const ok = await chegar(actions, { pickupCode: '57240' });
            expect(drenagem).toHaveBeenCalledTimes(1);
            expect(ok).toBe(true);
            expect(mockStartAttendanceAsync).toHaveBeenCalledWith(expect.objectContaining({ id: 'service-1', pickupCode: '57240' }));
            expect(mockEnqueue).not.toHaveBeenCalled();
            expect(mockShowToast).not.toHaveBeenCalled();
            expect(onSuccess).not.toHaveBeenCalled();
            act(() => tree.unmount());
        } finally {
            parar();
            settleRouteAction(queryClient, 'fila-1');
        }
    });

    it('online, código que só o servidor confere e a fila da rota não esvazia: avisa que ainda está enviando, sem fila e sem API', async () => {
        trackPendingRouteAction(queryClient, 'fila-1', { kind: 'SERVICE_COMPLETION', routingId: 'rota-1', serviceId: 'service-0' });
        const drenagem = jest.fn();
        const parar = subscribeOutboxDrainRequests(drenagem);
        try {
            const { tree, onSuccess, actions } = montarAcoes(queryClient, { required: true, allowBypass: true, allowOfflineCheck: false });
            const ok = await chegar(actions, { pickupCode: '57240' });
            expect(drenagem).toHaveBeenCalledTimes(1);
            expect(ok).toBe(false);
            expect(mockStartAttendanceAsync).not.toHaveBeenCalled();
            expect(mockEnqueue).not.toHaveBeenCalled();
            expect(onSuccess).not.toHaveBeenCalled();
            expect(mockShowToast).toHaveBeenCalledWith({
                message: 'Ainda enviando o que você fez antes nesta rota. Tente de novo em instantes.',
                type: 'error',
            });
            expect(actions().isStartingAttendance).toBe(false);
            act(() => tree.unmount());
        } finally {
            parar();
            settleRouteAction(queryClient, 'fila-1');
        }
    });

    it('online com ação anterior desta rota na fila: "Indo pra lá" vai para a fila, sem chamar a API', async () => {
        trackPendingRouteAction(queryClient, 'fila-1', { kind: 'SERVICE_COMPLETION', routingId: 'rota-1', serviceId: 'service-0' });
        try {
            const { tree, actions } = montarAcoes(queryClient);
            await act(async () => {
                actions().handleStartService();
            });
            expect(mockStartService).not.toHaveBeenCalled();
            expect(mockEnqueue).toHaveBeenCalledWith(queryClient, expect.objectContaining({ kind: 'SERVICE_START' }), 'tenant-1:driver-1');
            act(() => tree.unmount());
        } finally {
            settleRouteAction(queryClient, 'fila-1');
        }
    });

    it('online, "Indo pra lá" falha por rede: enfileira, sem toast', async () => {
        const { tree, actions } = montarAcoes(queryClient);
        mockStartService.mockImplementation(() => startError?.(ERRO_DE_REDE));

        await act(async () => {
            actions().handleStartService();
        });

        expect(mockEnqueue).toHaveBeenCalledWith(queryClient, expect.objectContaining({ kind: 'SERVICE_START' }), 'tenant-1:driver-1');
        expect(mockShowToast).not.toHaveBeenCalled();
        act(() => tree.unmount());
    });
});
