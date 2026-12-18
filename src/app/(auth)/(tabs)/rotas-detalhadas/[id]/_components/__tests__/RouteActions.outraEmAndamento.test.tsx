/**
 * Com OUTRA rota em andamento, o "Iniciar Rota" desta vem desabilitado e diz por quê. Antes ele ficava
 * habilitado e só o toque avisava; no navegador o aviso nem aparecia, e o botão parecia não responder.
 */
import React from 'react';

import { ThemeProvider } from '@shopify/restyle';
import TestRenderer, { act } from 'react-test-renderer';

import { theme } from '@/theme';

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
const { RouteActions } = require('../RouteActions');

const AVISO = 'Você já tem uma rota em andamento. Conclua-a antes de iniciar outra.';

function render(outraRotaEmAndamento: boolean) {
    const iniciarRota = jest.fn();
    mockRota = {
        routing: { id: 'r1', isAssigned: true, isInProgress: false, isCompleted: false, isCancelled: false },
        nenhumAndamento: false,
        outraRotaEmAndamento,
        isStarting: false,
        isCompleting: false,
        iniciarRota,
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
    const botao = r.root.findAll((n) => n.props.disabled !== undefined && typeof n.props.onPress === 'function')[0];
    return { json: JSON.stringify(r.toJSON()), botao, iniciarRota };
}

describe('RouteActions: Iniciar Rota com outra rota em andamento', () => {
    it('desabilita o botão e mostra o motivo', () => {
        const { json, botao } = render(true);
        expect(json).toContain('Iniciar Rota');
        expect(botao.props.disabled).toBe(true);
        expect(json).toContain(AVISO);
    });

    it('sem outra rota em andamento, o botão fica habilitado e sem aviso', () => {
        const { json, botao, iniciarRota } = render(false);
        expect(botao.props.disabled).toBe(false);
        expect(json).not.toContain(AVISO);
        act(() => botao.props.onPress());
        expect(iniciarRota).toHaveBeenCalledTimes(1);
    });
});
