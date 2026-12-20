import React from 'react';

import { ThemeProvider } from '@shopify/restyle';
import { onlineManager } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { theme } from '@/theme';


import { ReabrirParada } from '../ReabrirParada';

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

const mockReopen = jest.fn();
let mockReopenOpts: { onSuccess?: () => void; onError?: (e: unknown) => void } = {};
let mockRoutingStatus: string | undefined = 'IN_PROGRESS';
jest.mock('@/domain/agility/routing/useCase', () => ({
    useFindOneRouting: () => ({ routing: mockRoutingStatus ? { status: mockRoutingStatus } : null }),
    useReopenStop: (opts: typeof mockReopenOpts) => {
        mockReopenOpts = opts;
        return { reopenStop: mockReopen, isLoading: false };
    },
}));
const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));
jest.mock('@/components/Modal/Modal', () => ({
    __esModule: true,
    default: (p: { isVisible: boolean; onPress: () => void }) => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { Text } = require('react-native');
        return p.isVisible ? <Text testID="modal-reabrir" onPress={p.onPress}>modal</Text> : null;
    },
}));

function render(props: Partial<React.ComponentProps<typeof ReabrirParada>> = {}) {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <ReabrirParada serviceId="s1" routingId="r1" failed {...props} />
            </ThemeProvider>,
        );
    });
    return tree;
}

const botao = (tree: TestRenderer.ReactTestRenderer) =>
    tree.root.findAll((n) => typeof n.props.title === 'string' && n.props.title === 'Reabrir parada' && !!n.props.onPress).slice(0, 1);

describe('ReabrirParada (F6 item 22, tela da parada finalizada)', () => {
    beforeEach(() => {
        mockReopen.mockReset();
        mockRoutingStatus = 'IN_PROGRESS';
    });

    it('parada com insucesso em rota em andamento: o botão abre a confirmação e reabre', () => {
        const tree = render();
        expect(botao(tree)).toHaveLength(1);
        act(() => botao(tree)[0].props.onPress());
        act(() => tree.root.findByProps({ testID: 'modal-reabrir' }).props.onPress());
        expect(mockReopen).toHaveBeenCalledWith({ routingId: 'r1', serviceId: 's1' });
    });

    it('rota que não está em andamento: sem botão', () => {
        mockRoutingStatus = 'COMPLETED';
        expect(botao(render())).toHaveLength(0);
    });

    it('parada concluída com sucesso: sem botão', () => {
        expect(botao(render({ failed: false }))).toHaveLength(0);
    });

    it('sem rota: sem botão', () => {
        expect(botao(render({ routingId: null }))).toHaveLength(0);
    });
});

describe('ReabrirParada sem rede (Task 11)', () => {
    afterEach(() => {
        onlineManager.setOnline(true);
        mockReopen.mockReset();
        mockShowToast.mockReset();
    });

    it('offline: avisa "Disponível só com internet." e não chama a API', () => {
        mockRoutingStatus = 'IN_PROGRESS';
        const tree = render();
        act(() => botao(tree)[0].props.onPress());
        onlineManager.setOnline(false);

        act(() => tree.root.findByProps({ testID: 'modal-reabrir' }).props.onPress());

        expect(mockReopen).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Disponível só com internet.', type: 'error' });
        expect(tree.root.findAll((n) => n.props.testID === 'modal-reabrir')).toHaveLength(0);
    });

    it('sucesso: fecha a confirmação e avisa que a parada foi para o fim da rota', () => {
        const tree = render();
        act(() => botao(tree)[0].props.onPress());
        act(() => tree.root.findByProps({ testID: 'modal-reabrir' }).props.onPress());

        act(() => mockReopenOpts.onSuccess?.());

        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Parada reaberta. Ela está agora no fim da rota.', type: 'success' });
        expect(tree.root.findAll((n) => n.props.testID === 'modal-reabrir')).toHaveLength(0);
    });
});
