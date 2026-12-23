/**
 * `useStopActions` só inicia parada e atendimento: nenhum dos dois conclui nada, então não
 * invalidam o dinheiro. A conclusão mora em `useServiceCompletion` (completion-details), o
 * único caminho que leva o valor recebido (F5b, R8).
 *
 * Camada HTTP (ver `test/README.md`): os hooks `useStartService`/`useStartAttendance`, o service, a API e os
 * interceptors do `apiConfig` são os reais. O servidor é o `setupFakeApi`, e os testes conferem o que sai para ele
 * (método, path, corpo). Continuam mockados a fila offline (`enqueueRouteAction`, que grava em disco), o GPS, o toast
 * e o router.
 */
import React from 'react';

import { onlineManager, type QueryClient } from '@tanstack/react-query';
import { act } from 'react-test-renderer';

import { KEY_FINANCE, KEY_WALLET } from '@/domain/queryKeys';
import { settleRouteAction, trackPendingRouteAction } from '@/services/offline/localProjection';
import { subscribeOutboxDrainRequests } from '@/services/outbox/outboxEvents';
import { fail, networkError, ok, setupFakeApi } from '@test/http/fakeApi';
import { createTestQueryClient, flush, renderWithProviders } from '@test/render';

import { useStopActions, type StartAttendanceArgs } from '../useStopActions';

const mockRouter = { push: jest.fn(), back: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));

const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));

jest.mock('@/services/location/getCurrentCoords', () => ({ getCurrentCoords: jest.fn().mockResolvedValue(undefined) }));

const mockEnqueue = jest.fn();
jest.mock('@/services/offline/routeActions', () => ({ enqueueRouteAction: (...a: unknown[]) => mockEnqueue(...a) }));
jest.mock('@/services/outbox/useOutboxSync', () => ({ useOutboxOwner: () => 'tenant-1:driver-1' }));

const START = '/services/:id/start';
const START_ATTENDANCE = '/services/:id/start-attendance';
const SERVICE_UPDATED_AT = '2026-12-16T10:00:00.000Z';
const SERVICO_ATUALIZADO = { id: 'service-1', status: 'IN_ATTENDANCE', updatedAt: SERVICE_UPDATED_AT };

const http = setupFakeApi();

type Gate = { required: boolean; allowBypass: boolean; allowOfflineCheck: boolean };

async function montarAcoes(queryClient: QueryClient, opts: { pickupGate?: Gate; serviceStatus?: string } = {}) {
    const onSuccess = jest.fn();
    const ref: { current?: ReturnType<typeof useStopActions> } = {};
    function Probe() {
        ref.current = useStopActions({
            serviceId: 'service-1',
            routeId: 'rota-1',
            serviceStatus: opts.serviceStatus as never,
            onSuccess,
            pickupGate: opts.pickupGate,
        });
        return null;
    }
    await renderWithProviders(<Probe />, { queryClient });
    return { onSuccess, actions: () => ref.current! };
}

async function chegar(actions: () => ReturnType<typeof useStopActions>, args?: StartAttendanceArgs) {
    let ok: boolean | undefined;
    await act(async () => {
        ok = await actions().handleStartAttendance(args);
    });
    return ok;
}

async function irPraLa(actions: () => ReturnType<typeof useStopActions>) {
    await act(async () => {
        actions().handleStartService();
    });
    await flush();
}

describe('useStopActions — invalidação de dinheiro (Task F5)', () => {
    let queryClient: QueryClient;

    beforeEach(() => {
        queryClient = createTestQueryClient();
        queryClient.setQueryData([KEY_WALLET, 'balance'], {});
        queryClient.setQueryData([KEY_FINANCE, 'payments', 'infinite', { startDate: '2026-09-01' }], {});
    });
    afterEach(() => jest.clearAllMocks());

    const isMoneyInvalidated = () =>
        queryClient.getQueryState([KEY_WALLET, 'balance'])?.isInvalidated === true &&
        queryClient.getQueryState([KEY_FINANCE, 'payments', 'infinite', { startDate: '2026-09-01' }])?.isInvalidated === true;

    // O controle positivo da conclusão (invalida carteira e financeiro) vive em
    // `useServiceCompletion.test.tsx`; aqui só se prova que iniciar não invalida.
    it('start service concluído (NÃO é conclusão de parada): não invalida dinheiro', async () => {
        http.on('PATCH', START, ok({ ...SERVICO_ATUALIZADO, status: 'IN_PROGRESS' }));
        const { onSuccess, actions } = await montarAcoes(queryClient);

        await irPraLa(actions);

        expect(http.callsTo('PATCH', START).map((c) => c.path)).toEqual(['/services/service-1/start']);
        expect(onSuccess).toHaveBeenCalled();
        expect(isMoneyInvalidated()).toBe(false);
    });

    it('start attendance concluído (NÃO é conclusão de parada): não invalida dinheiro', async () => {
        http.on('PATCH', START_ATTENDANCE, ok(SERVICO_ATUALIZADO));
        const { onSuccess, actions } = await montarAcoes(queryClient);

        const ok_ = await chegar(actions);
        await flush();

        expect(ok_).toBe(true);
        expect(http.callsTo('PATCH', START_ATTENDANCE)).toHaveLength(1);
        expect(onSuccess).toHaveBeenCalled();
        expect(isMoneyInvalidated()).toBe(false);
    });
});

describe('useStopActions — chegada online: o que vai para o servidor', () => {
    let queryClient: QueryClient;
    beforeEach(() => {
        queryClient = createTestQueryClient();
        queryClient.setQueryData(['services', 'service-1'], { result: { id: 'service-1', status: 'IN_PROGRESS', updatedAt: SERVICE_UPDATED_AT } });
    });
    afterEach(() => jest.clearAllMocks());

    it('"Estou aqui" com código: PATCH /services/service-1/start-attendance só com o código, e segue', async () => {
        http.on('PATCH', START_ATTENDANCE, ok(SERVICO_ATUALIZADO));
        const { onSuccess, actions } = await montarAcoes(queryClient, { serviceStatus: 'IN_PROGRESS' });

        const ok_ = await chegar(actions, { pickupCode: '57240' });

        expect(ok_).toBe(true);
        expect(http.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['PATCH /services/service-1/start-attendance']);
        // Sem GPS (`getCurrentCoords` devolve undefined) o corpo não leva latitude/longitude.
        expect(http.lastCall('PATCH', START_ATTENDANCE)?.body).toEqual({ pickupCode: '57240' });
        expect(onSuccess).toHaveBeenCalled();
        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('"Estou aqui" com motivo de dispensa: o corpo leva reasonCode e reasonText', async () => {
        http.on('PATCH', START_ATTENDANCE, ok(SERVICO_ATUALIZADO));
        const { actions } = await montarAcoes(queryClient, { serviceStatus: 'IN_PROGRESS' });

        await chegar(actions, { reasonCode: 'CLIENTE_AUSENTE', reasonText: 'Portão fechado' });

        expect(http.lastCall('PATCH', START_ATTENDANCE)?.body).toEqual({ reasonCode: 'CLIENTE_AUSENTE', reasonText: 'Portão fechado' });
    });
});

const RECUSA_DO_CODIGO = fail(400, 'BAD', 'Código de retirada inválido');

describe('useStopActions — sem internet a ação vai para a fila (Task 11)', () => {
    let queryClient: QueryClient;

    beforeEach(() => {
        queryClient = createTestQueryClient();
        queryClient.setQueryData(['services', 'service-1'], { result: { id: 'service-1', status: 'IN_PROGRESS', updatedAt: SERVICE_UPDATED_AT } });
        mockEnqueue.mockResolvedValue(undefined);
    });

    afterEach(() => {
        onlineManager.setOnline(true);
        jest.clearAllMocks();
    });

    const montar = (pickupGate?: Gate) => montarAcoes(queryClient, { pickupGate, serviceStatus: 'IN_PROGRESS' });

    it('offline, "Estou aqui" com código: enfileira SERVICE_ATTENDANCE com o código, sem chamar a API, e segue', async () => {
        onlineManager.setOnline(false);
        const { onSuccess, actions } = await montar();

        const ok_ = await chegar(actions, { pickupCode: '1234' });

        expect(ok_).toBe(true);
        expect(http.calls).toEqual([]);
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
    });

    it('online, mas a chamada falha por rede: o erro não vira toast, enfileira e devolve true', async () => {
        http.on('PATCH', START_ATTENDANCE, networkError());
        const { actions } = await montar();

        const ok_ = await chegar(actions, { pickupCode: '57240' });

        expect(ok_).toBe(true);
        expect(http.callsTo('PATCH', START_ATTENDANCE)).toHaveLength(1);
        expect(mockEnqueue).toHaveBeenCalledWith(
            queryClient,
            expect.objectContaining({ kind: 'SERVICE_ATTENDANCE', payload: { pickupCode: '57240' } }),
            'tenant-1:driver-1',
        );
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('"Estou aqui" que cai por rede depois do timeout: a hora do fato é a do toque', async () => {
        jest.useFakeTimers({ now: new Date('2026-12-16T12:00:00.000Z'), doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask', 'setInterval'] });
        try {
            http.on('PATCH', START_ATTENDANCE, () => {
                jest.setSystemTime(new Date('2026-12-16T12:01:00.000Z'));
                return networkError();
            });
            const { actions } = await montar();
            await chegar(actions, { reasonCode: 'CLIENTE_AUSENTE' });
            expect(mockEnqueue).toHaveBeenCalledWith(
                queryClient,
                expect.objectContaining({ kind: 'SERVICE_ATTENDANCE', occurredAt: '2026-12-16T12:00:00.000Z' }),
                'tenant-1:driver-1',
            );
        } finally {
            jest.useRealTimers();
        }
    });

    it('online, recusa do servidor (4xx): não enfileira e devolve false, com o toast de hoje', async () => {
        http.on('PATCH', START_ATTENDANCE, RECUSA_DO_CODIGO);
        const { actions } = await montar();

        const ok_ = await chegar(actions, { pickupCode: '57240' });

        expect(ok_).toBe(false);
        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Código de retirada inválido', type: 'error' });
    });

    it('conferência offline desligada: a chegada com código fica bloqueada sem rede', async () => {
        onlineManager.setOnline(false);
        const { onSuccess, actions } = await montar({ required: true, allowBypass: true, allowOfflineCheck: false });

        const ok_ = await chegar(actions, { pickupCode: '57240' });

        expect(ok_).toBe(false);
        expect(http.calls).toEqual([]);
        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(onSuccess).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Esta parada exige conexão para conferir o código.', type: 'error' });
    });

    it('conferência offline desligada: o motivo (bypass) segue liberado sem rede', async () => {
        onlineManager.setOnline(false);
        const { actions } = await montar({ required: true, allowBypass: true, allowOfflineCheck: false });

        const ok_ = await chegar(actions, { reasonCode: 'CLIENTE_AUSENTE' });

        expect(ok_).toBe(true);
        expect(mockEnqueue).toHaveBeenCalledWith(
            queryClient,
            expect.objectContaining({ kind: 'SERVICE_ATTENDANCE', payload: { reasonCode: 'CLIENTE_AUSENTE' } }),
            'tenant-1:driver-1',
        );
    });

    it('a fila não grava (disco cheio): não avança e avisa', async () => {
        onlineManager.setOnline(false);
        mockEnqueue.mockRejectedValue(new Error('disco cheio'));
        const { onSuccess, actions } = await montar();

        const ok_ = await chegar(actions);

        expect(ok_).toBe(false);
        expect(onSuccess).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    });

    it('offline, "Indo pra lá": enfileira SERVICE_START sem chamar a API', async () => {
        onlineManager.setOnline(false);
        const { onSuccess, actions } = await montar();

        await irPraLa(actions);

        expect(http.calls).toEqual([]);
        expect(mockEnqueue).toHaveBeenCalledWith(
            queryClient,
            { kind: 'SERVICE_START', routingId: 'rota-1', serviceId: 'service-1', baseUpdatedAt: SERVICE_UPDATED_AT, payload: {}, occurredAt: expect.any(String) },
            'tenant-1:driver-1',
        );
        expect(onSuccess).toHaveBeenCalled();
    });

    it('online com ação anterior desta rota na fila: "Estou aqui" vai para a fila atrás dela, sem chamar a API', async () => {
        trackPendingRouteAction(queryClient, 'fila-1', { kind: 'SERVICE_COMPLETION', routingId: 'rota-1', serviceId: 'service-0' });
        try {
            const { onSuccess, actions } = await montar();
            const ok_ = await chegar(actions, { reasonCode: 'CLIENTE_AUSENTE' });
            expect(ok_).toBe(true);
            expect(http.calls).toEqual([]);
            expect(mockEnqueue).toHaveBeenCalledWith(
                queryClient,
                expect.objectContaining({ kind: 'SERVICE_ATTENDANCE', routingId: 'rota-1', serviceId: 'service-1' }),
                'tenant-1:driver-1',
            );
            expect(onSuccess).toHaveBeenCalled();
        } finally {
            settleRouteAction(queryClient, 'fila-1');
        }
    });

    it('online, código que só o servidor confere e ação anterior desta rota na fila: pede o envio, a fila esvazia e a chegada vai online', async () => {
        trackPendingRouteAction(queryClient, 'fila-1', { kind: 'SERVICE_COMPLETION', routingId: 'rota-1', serviceId: 'service-0' });
        http.on('PATCH', START_ATTENDANCE, ok(SERVICO_ATUALIZADO));
        const drenagem = jest.fn(() => settleRouteAction(queryClient, 'fila-1'));
        const parar = subscribeOutboxDrainRequests(drenagem);
        try {
            const { onSuccess, actions } = await montar({ required: true, allowBypass: true, allowOfflineCheck: false });
            const ok_ = await chegar(actions, { pickupCode: '57240' });
            expect(drenagem).toHaveBeenCalledTimes(1);
            expect(ok_).toBe(true);
            expect(http.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['PATCH /services/service-1/start-attendance']);
            expect(http.lastCall('PATCH', START_ATTENDANCE)?.body).toEqual({ pickupCode: '57240' });
            expect(mockEnqueue).not.toHaveBeenCalled();
            expect(mockShowToast).not.toHaveBeenCalled();
            // Com o hook real, o servidor aceitou e o `onSuccess` da mutation avança a tela (com o useCase mockado o
            // teste antigo afirmava o contrário, porque o mock nunca chamava o `onSuccess`).
            expect(onSuccess).toHaveBeenCalledTimes(1);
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
            const { onSuccess, actions } = await montar({ required: true, allowBypass: true, allowOfflineCheck: false });
            const ok_ = await chegar(actions, { pickupCode: '57240' });
            expect(drenagem).toHaveBeenCalledTimes(1);
            expect(ok_).toBe(false);
            expect(http.calls).toEqual([]);
            expect(mockEnqueue).not.toHaveBeenCalled();
            expect(onSuccess).not.toHaveBeenCalled();
            expect(mockShowToast).toHaveBeenCalledWith({
                message: 'Ainda enviando o que você fez antes nesta rota. Tente de novo em instantes.',
                type: 'error',
            });
            expect(actions().isStartingAttendance).toBe(false);
        } finally {
            parar();
            settleRouteAction(queryClient, 'fila-1');
        }
    });

    it('online com ação anterior desta rota na fila: "Indo pra lá" vai para a fila, sem chamar a API', async () => {
        trackPendingRouteAction(queryClient, 'fila-1', { kind: 'SERVICE_COMPLETION', routingId: 'rota-1', serviceId: 'service-0' });
        try {
            const { actions } = await montar();
            await irPraLa(actions);
            expect(http.calls).toEqual([]);
            expect(mockEnqueue).toHaveBeenCalledWith(queryClient, expect.objectContaining({ kind: 'SERVICE_START' }), 'tenant-1:driver-1');
        } finally {
            settleRouteAction(queryClient, 'fila-1');
        }
    });

    it('online, "Indo pra lá" falha por rede: enfileira, sem toast', async () => {
        http.on('PATCH', START, networkError());
        const { actions } = await montar();

        await irPraLa(actions);

        expect(http.callsTo('PATCH', START)).toHaveLength(1);
        expect(mockEnqueue).toHaveBeenCalledWith(queryClient, expect.objectContaining({ kind: 'SERVICE_START' }), 'tenant-1:driver-1');
        expect(mockShowToast).not.toHaveBeenCalled();
    });
});
