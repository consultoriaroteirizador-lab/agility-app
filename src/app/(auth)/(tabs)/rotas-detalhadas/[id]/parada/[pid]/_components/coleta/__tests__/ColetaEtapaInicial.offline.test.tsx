/**
 * Task 11: sem rede, o servidor não confere o código de retirada. A tela barra antes de chamar a chegada:
 * conferência offline desligada → "exige conexão"; ligada → só a forma (Damm) do código digitado.
 */
import React from 'react';

import { onlineManager } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { ColetaEtapaInicial } from '../ColetaEtapaInicial';

// Sem JSX nas fábricas: o React Compiler injetaria o cache `_c`, que o jest.mock recusa.
let mockButtons: Record<string, { disabled?: boolean; onPress: () => void }> = {};
jest.mock('@/components', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    const casca = (props: { children?: unknown; title?: unknown }) => createElement(View, null, props.title, props.children);
    const button = (props: { title: string; disabled?: boolean; onPress: () => void }) => {
        mockButtons[props.title] = props;
        return null;
    };
    return { Box: casca, Button: button, ScreenBase: casca, Text: casca };
});
jest.mock('@/components/Button/ButtonBack', () => ({ ButtonBack: () => null }));
jest.mock('expo-router', () => ({ router: { back: jest.fn() } }));
jest.mock('../../shared/PickupCodeCard', () => ({ PickupCodeCard: () => null }));
jest.mock('../../shared/ServiceLinesTag', () => ({ ServiceLinesTag: () => null }));
jest.mock('../../shared/StopRouteMap', () => ({ StopRouteMap: () => null }));

const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));

const mockStartAttendance = jest.fn();
let mockStopActionsParams: { pickupGate?: unknown } | undefined;
jest.mock('../../../_hooks/useStopActions', () => ({
    useStopActions: (params: { pickupGate?: unknown }) => {
        mockStopActionsParams = params;
        return { handleStartService: jest.fn(), handleStartAttendance: mockStartAttendance, isStarting: false, isStartingAttendance: false };
    },
}));

const mockSetEtapa = jest.fn();
let mockParada: Record<string, unknown>;
jest.mock('../../../_context/ParadaContext', () => ({ useParada: () => mockParada }));

function parada(allowOfflineCheck: boolean, pickupCode: string, bypass: string | null = null) {
    return {
        service: {
            id: 's-1',
            routingId: 'r-1',
            serviceType: 'PICKUP',
            status: 'IN_PROGRESS',
            confirmationCode: { requirePickupCode: true, requireDeliveryCode: false, allowCodeBypass: true, allowOfflineCheck },
        },
        effectiveAddress: null,
        setEtapa: mockSetEtapa,
        rotaId: 'r-1',
        startBlockReason: null,
        pickupCode,
        pickupBypassReasonCode: bypass,
        pickupBypassReasonText: '',
    };
}

async function tocarEstouAqui() {
    act(() => {
        TestRenderer.create(<ColetaEtapaInicial />);
    });
    await act(async () => {
        await mockButtons['Estou aqui!'].onPress();
    });
}

describe('ColetaEtapaInicial — código de retirada sem rede (Task 11)', () => {
    beforeEach(() => {
        mockButtons = {};
        mockStartAttendance.mockResolvedValue(true);
    });
    afterEach(() => {
        onlineManager.setOnline(true);
        jest.clearAllMocks();
    });

    it('conferência offline ligada: 5 dígitos com verificador errado bloqueia', async () => {
        onlineManager.setOnline(false);
        mockParada = parada(true, '57241');

        await tocarEstouAqui();

        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Código inválido, confira com o cliente.', type: 'error' });
        expect(mockStartAttendance).not.toHaveBeenCalled();
        expect(mockSetEtapa).not.toHaveBeenCalled();
    });

    it('conferência offline desligada: bloqueia sem rede', async () => {
        onlineManager.setOnline(false);
        mockParada = parada(false, '57240');

        await tocarEstouAqui();

        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Esta parada exige conexão para conferir o código.', type: 'error' });
        expect(mockStartAttendance).not.toHaveBeenCalled();
    });

    it('conferência offline desligada: o motivo (bypass) segue sem rede', async () => {
        onlineManager.setOnline(false);
        mockParada = parada(false, '', 'CLIENTE_AUSENTE');

        await tocarEstouAqui();

        expect(mockStartAttendance).toHaveBeenCalledWith({ reasonCode: 'CLIENTE_AUSENTE', reasonText: undefined });
        expect(mockSetEtapa).toHaveBeenCalledWith(2);
    });

    it('conferência offline ligada: código válido segue para a chegada (fila) e o gate vai junto', async () => {
        onlineManager.setOnline(false);
        mockParada = parada(true, '57240');

        await tocarEstouAqui();

        expect(mockStartAttendance).toHaveBeenCalledWith({ pickupCode: '57240' });
        expect(mockStopActionsParams?.pickupGate).toEqual({ required: true, allowBypass: true, allowOfflineCheck: true });
        expect(mockSetEtapa).toHaveBeenCalledWith(2);
    });

    it('online: o código inválido mantém a mensagem de hoje (o servidor confere)', async () => {
        mockParada = parada(false, '57241');

        await tocarEstouAqui();

        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Informe o código de retirada ou o motivo.', type: 'error' });
    });
});
