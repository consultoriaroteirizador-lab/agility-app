import React from 'react';

import { ThemeProvider } from '@shopify/restyle';
import TestRenderer, { act } from 'react-test-renderer';

import { theme } from '@/theme';

jest.mock('react-native-webview', () => ({ WebView: () => null }));
jest.mock('@react-native-async-storage/async-storage', () =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-background-geolocation', () => ({
    __esModule: true,
    default: { ready: jest.fn(), onLocation: jest.fn(), removeListeners: jest.fn() },
}));
jest.mock('@/components/Icon/LocalIcon', () => ({ LocalIcon: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

import { StopActions } from '../StopActions';

const base = {
    isPending: false,
    isInProgress: false,
    isInAttendance: false,
    isCompleted: false,
    isCanceled: false,
    isFailed: false,
    canStartService: false,
    isNextStop: false,
    hasOtherServiceInProgress: false,
    canCompleteRouting: false,
    startBlockReason: null,
    hasArrivedAtLocation: false,
    onGoToLocation: jest.fn(),
    onArrivedAtLocation: jest.fn(),
    onServiceCompleted: jest.fn(),
    onServiceNotCompleted: jest.fn(),
};

function render(props: Partial<React.ComponentProps<typeof StopActions>>) {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <StopActions {...base} {...props} />
            </ThemeProvider>,
        );
    });
    return tree;
}

const textos = (t: TestRenderer.ReactTestRenderer) =>
    t.root.findAll((n) => typeof n.props.children === 'string').map((n) => n.props.children as string);
const botao = (t: TestRenderer.ReactTestRenderer, title: string) =>
    t.root.findAll((n) => n.props.title === title && typeof n.props.onPress === 'function')[0];

// F6 item 22: o motorista reabre a parada com insucesso; ela volta pendente no fim da rota.
describe('StopActions — parada com insucesso', () => {
    it('mostra "Reabrir parada" e chama onReopen', () => {
        const onReopen = jest.fn();
        const t = render({ isFailed: true, onReopen });
        expect(textos(t)).toContain('Parada com insucesso');
        act(() => botao(t, 'Reabrir parada').props.onPress());
        expect(onReopen).toHaveBeenCalled();
    });

    it('não oferece "Indo pra lá" na parada com insucesso', () => {
        const t = render({ isFailed: true, onReopen: jest.fn() });
        expect(botao(t, 'Indo pra lá')).toBeUndefined();
    });

    it('reabrindo: botão desabilitado com o texto de espera', () => {
        const t = render({ isFailed: true, onReopen: jest.fn(), isReopening: true });
        expect(botao(t, 'Reabrindo...').props.disabled).toBe(true);
    });

    it('parada concluída não tem "Reabrir parada"', () => {
        const t = render({ isCompleted: true, onReopen: jest.fn() });
        expect(botao(t, 'Reabrir parada')).toBeUndefined();
    });
});
