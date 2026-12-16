/** Task 12: parada com `__pendingSync` (ação ainda na fila) mostra "Aguardando envio". */
import React from 'react';

import { ThemeProvider } from '@shopify/restyle';
import TestRenderer, { act } from 'react-test-renderer';

import { theme } from '@/theme';

jest.mock('react-native-webview', () => ({ WebView: () => null }));
jest.mock('react-native-background-geolocation', () => ({ __esModule: true, default: { ready: jest.fn(), onLocation: jest.fn(), removeListeners: jest.fn() } }));
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('@/components/Icon/LocalIcon', () => ({ LocalIcon: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialIcons: () => null }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ParadaCard } = require('../ParadaCard');

function render(parada: Record<string, unknown>) {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
        r = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <ParadaCard parada={{ id: 's1', ...parada }} onPress={() => undefined} />
            </ThemeProvider>,
        );
    });
    return JSON.stringify(r.toJSON());
}

describe('ParadaCard __pendingSync', () => {
    it('mostra "Aguardando envio"', () => {
        expect(render({ __pendingSync: true })).toContain('Aguardando envio');
    });
    it('sem __pendingSync nada muda', () => {
        expect(render({})).not.toContain('Aguardando envio');
    });
});
