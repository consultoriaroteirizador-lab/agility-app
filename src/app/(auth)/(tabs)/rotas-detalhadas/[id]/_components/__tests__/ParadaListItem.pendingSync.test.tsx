/** Task 12: o card da lista mostra "Aguardando envio" quando um pedido da parada tem ação na fila. */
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
jest.mock('../../_context/RotaContext', () => ({
    useRota: () => ({ navegarParaParada: jest.fn(), abrirNavegacao: jest.fn(), routing: { isInProgress: true } }),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ParadaListItem } = require('../ParadaListItem');

function render(pedido: Record<string, unknown>) {
    const parada = {
        numero: 1, serviceId: 's1', pedidos: [{ id: 's1', ...pedido }], chaveParada: 'k', nome: 'Cliente', endereco: 'Rua A',
        horarioInicio: '--:--', horarioFim: '--:--', tipo: 'Entrega', status: 'pendente',
    };
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
        r = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <ParadaListItem parada={parada} />
            </ThemeProvider>,
        );
    });
    return JSON.stringify(r.toJSON());
}

describe('ParadaListItem __pendingSync', () => {
    it('mostra "Aguardando envio"', () => {
        expect(render({ __pendingSync: true })).toContain('Aguardando envio');
    });
    it('sem __pendingSync nada muda', () => {
        expect(render({})).not.toContain('Aguardando envio');
    });
});
