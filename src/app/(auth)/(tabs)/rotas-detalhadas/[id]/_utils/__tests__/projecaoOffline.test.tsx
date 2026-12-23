/**
 * As telas da rota leem os booleanos do back (`isCompleted`, `isInProgress`, `isAssigned`...), não o `status`.
 * A projeção local (ação feita sem internet) precisa reescrever os dois juntos; senão a parada concluída offline
 * continua "em atendimento" e a rota iniciada offline continua com "Iniciar rota" — a rota trava.
 */
import React from 'react';

import { ThemeProvider } from '@shopify/restyle';
import { QueryClient } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { getParadaStatus } from '@/domain/agility/routing/paradaStatus';
import { findOutrasParadas, findProximaParada, isNenhumAndamento, mapServicesToParadas } from '@/domain/agility/routing/routeCalculations';
import type { ServiceResponse } from '@/domain/agility/service/dto/response/service.response';
import { ServiceStatus } from '@/domain/agility/service/dto/types';
import { applyLocalAction } from '@/services/offline/localProjection';
import { theme } from '@/theme';

import { useStopStatus } from '../../parada/[pid]/_hooks/useStopStatus';

jest.mock('react-native-webview', () => ({ WebView: () => null }));
jest.mock('react-native-background-geolocation', () => ({ __esModule: true, default: { ready: jest.fn(), onLocation: jest.fn(), removeListeners: jest.fn() } }));
jest.mock('@react-native-async-storage/async-storage', () =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@/components/Icon/LocalIcon', () => ({ LocalIcon: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialIcons: () => null }));

let mockRota: Record<string, unknown> = {};
jest.mock('../../_context/RotaContext', () => ({
    useRota: () => mockRota,
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { RouteActions } = require('../../_components/RouteActions');

/** Como o back manda: os booleanos são calculados a partir do status (`service.entity`). */
function servico(id: string, status: string, sequenceOrder: number): ServiceResponse {
    return {
        id,
        status,
        sequenceOrder,
        serviceType: 'DELIVERY',
        addressId: `end-${id}`,
        isPending: status === 'PENDING',
        isAssigned: status === 'ASSIGNED',
        isInProgress: status === 'IN_PROGRESS',
        isInAttendance: status === 'IN_ATTENDANCE',
        isCompleted: status === 'COMPLETED',
        isFailed: status === 'FAILED',
        isCanceled: status === 'CANCELED',
    } as unknown as ServiceResponse;
}

function rotaDoBack(status: string) {
    return {
        id: 'r1',
        status,
        isAssigned: status === 'ASSIGNED',
        isInProgress: status === 'IN_PROGRESS',
        isCompleted: status === 'COMPLETED',
        isCancelled: false,
    };
}

function seed(qc: QueryClient, rotaStatus: string, paradas: ServiceResponse[]) {
    qc.setQueryData(['routings', 'r1'], { result: rotaDoBack(rotaStatus) });
    qc.setQueryData(['services', 'routing', 'r1'], { result: paradas });
}

const servicos = (qc: QueryClient) => (qc.getQueryData(['services', 'routing', 'r1']) as { result: ServiceResponse[] }).result;
const rotaNoCache = (qc: QueryClient) => (qc.getQueryData(['routings', 'r1']) as { result: Record<string, unknown> }).result;

/** O RouteActions com o que o RotaContext entrega: a rota do cache e o "nenhum andamento" das paradas. */
function renderRouteActions(qc: QueryClient) {
    const paradas = mapServicesToParadas(servicos(qc));
    const proxima = findProximaParada(paradas);
    mockRota = {
        routing: rotaNoCache(qc),
        nenhumAndamento: isNenhumAndamento(proxima, findOutrasParadas(paradas, proxima)),
        isStarting: false,
        isCompleting: false,
        iniciarRota: jest.fn(),
        setPopupConcluirRota: jest.fn(),
    };
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
        r = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <RouteActions />
            </ThemeProvider>,
        );
    });
    return JSON.stringify(r.toJSON());
}

function stopStatus(services: ServiceResponse[], currentServiceId: string) {
    let captured: ReturnType<typeof useStopStatus> | undefined;
    const all = services as unknown as Parameters<typeof useStopStatus>[0]['allServices'];
    function Probe() {
        captured = useStopStatus({
            service: all.find((s) => s.id === currentServiceId) ?? null,
            allServices: all,
            currentServiceId,
        });
        return null;
    }
    act(() => {
        TestRenderer.create(<Probe />);
    });
    if (!captured) throw new Error('useStopStatus não retornou nada');
    return captured;
}

describe('projeção offline lida pelas telas da rota', () => {
    let qc: QueryClient;
    beforeEach(() => {
        qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
    });
    afterEach(() => qc.clear());

    it('parada concluída offline: a lista mostra concluída, não "em atendimento"', () => {
        seed(qc, 'IN_PROGRESS', [servico('s1', 'IN_ATTENDANCE', 1), servico('s2', 'ASSIGNED', 2)]);
        applyLocalAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1' });

        const [s1] = servicos(qc);
        expect(getParadaStatus(s1)).toBe('concluida-sucesso');
        expect(mapServicesToParadas(servicos(qc)).map((p) => p.status)).toEqual(['concluida-sucesso', 'pendente']);
    });

    it('insucesso offline: a parada fica com insucesso', () => {
        seed(qc, 'IN_PROGRESS', [servico('s1', 'IN_ATTENDANCE', 1)]);
        applyLocalAction(qc, { kind: 'SERVICE_OCCURRENCE', routingId: 'r1', serviceId: 's1' });
        expect(getParadaStatus(servicos(qc)[0])).toBe('concluida-insucesso');
    });

    it('a caminho e chegada offline: em andamento e em atendimento', () => {
        seed(qc, 'IN_PROGRESS', [servico('s1', 'ASSIGNED', 1), servico('s2', 'ASSIGNED', 2)]);
        applyLocalAction(qc, { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1' });
        expect(getParadaStatus(servicos(qc)[0])).toBe('em-andamento');
        applyLocalAction(qc, { kind: 'SERVICE_ATTENDANCE', routingId: 'r1', serviceId: 's1' });
        expect(getParadaStatus(servicos(qc)[0])).toBe('em-atendimento');
    });

    it('depois de concluir offline, a próxima parada não fica bloqueada por "outra em andamento"', () => {
        seed(qc, 'IN_PROGRESS', [servico('s1', 'IN_ATTENDANCE', 1), servico('s2', 'PENDING', 2)]);
        applyLocalAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1' });

        const status = stopStatus(servicos(qc), 's2');
        expect(status.hasOtherServiceInProgress).toBe(false);
        expect(status.startBlockReason).toBeNull();
        expect(status.canStartService).toBe(true);
    });

    it('todas as paradas encerradas offline: a parada permite concluir a rota', () => {
        seed(qc, 'IN_PROGRESS', [servico('s1', 'IN_ATTENDANCE', 1), servico('s2', 'IN_PROGRESS', 2)]);
        applyLocalAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1' });
        applyLocalAction(qc, { kind: 'SERVICE_OCCURRENCE', routingId: 'r1', serviceId: 's2' });
        expect(stopStatus(servicos(qc), 's2').canCompleteRouting).toBe(true);
    });

    it('rota iniciada offline: "Iniciar Rota" some', () => {
        seed(qc, 'ASSIGNED', [servico('s1', 'ASSIGNED', 1)]);
        expect(renderRouteActions(qc)).toContain('Iniciar Rota');

        applyLocalAction(qc, { kind: 'ROUTING_START', routingId: 'r1' });
        const routing = rotaNoCache(qc);
        // A tela da rota só mostra o bloco de início com `isAssigned && !isInProgress`.
        expect(routing.isAssigned === true && routing.isInProgress !== true).toBe(false);
        expect(renderRouteActions(qc)).not.toContain('Iniciar Rota');
    });

    it('rota iniciada offline e todas as paradas encerradas offline: "Concluir Rota" aparece', () => {
        seed(qc, 'ASSIGNED', [servico('s1', 'ASSIGNED', 1), servico('s2', 'ASSIGNED', 2)]);
        applyLocalAction(qc, { kind: 'ROUTING_START', routingId: 'r1' });
        expect(renderRouteActions(qc)).not.toContain('Concluir Rota');

        for (const id of ['s1', 's2']) {
            applyLocalAction(qc, { kind: 'SERVICE_START', routingId: 'r1', serviceId: id });
            applyLocalAction(qc, { kind: 'SERVICE_ATTENDANCE', routingId: 'r1', serviceId: id });
        }
        applyLocalAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1' });
        applyLocalAction(qc, { kind: 'SERVICE_OCCURRENCE', routingId: 'r1', serviceId: 's2' });

        const html = renderRouteActions(qc);
        expect(html).toContain('Concluir Rota');
        expect(html).not.toContain('Iniciar Rota');
    });

    it('rota concluída offline: nenhum botão de rota', () => {
        seed(qc, 'IN_PROGRESS', [servico('s1', 'COMPLETED', 1)]);
        applyLocalAction(qc, { kind: 'ROUTING_COMPLETE', routingId: 'r1' });
        expect(rotaNoCache(qc)).toMatchObject({ status: 'COMPLETED', isCompleted: true, isInProgress: false });
        expect(renderRouteActions(qc)).toBe('null');
    });

    it('parada cancelada pela central: a projeção não mexe nos booleanos dela', () => {
        seed(qc, 'IN_PROGRESS', [servico('s1', ServiceStatus.CANCELED, 1)]);
        applyLocalAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1' });
        expect(servicos(qc)[0]).toMatchObject({ status: 'CANCELED', isCanceled: true, isCompleted: false });
    });
});
