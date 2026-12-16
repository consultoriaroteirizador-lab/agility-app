/**
 * Menu: "Abastecer" só com veículo associado e que não seja elétrico. Carregando ou com erro do contexto
 * (422 sem veículo, outra filial, elétrico; rede), o item não aparece.
 */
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

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter, useFocusEffect: jest.fn() }));

// O que o menu desenha além da lista (foto, digital, modal de saída) não entra neste teste.
jest.mock('@/components/ProfilePhotoPicker', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/BiometricToggle', () => ({ BiometricToggle: () => null }));
jest.mock('@/components/Modal/Modal', () => ({
    __esModule: true,
    default: ({ isVisible, children }: { isVisible: boolean; children: React.ReactNode }) => (isVisible ? children : null),
}));
jest.mock('../_components/BiometricPasswordPrompt', () => ({ BiometricPasswordPrompt: () => null }));
jest.mock('../_hooks/useBiometricActivation', () => ({ useBiometricActivation: () => ({}) }));

const mockCtx = jest.fn();
jest.mock('@/domain/agility/fuelEntry', () => ({ useFuelEntryContext: () => mockCtx() }));
const mockRemove = jest.fn();
jest.mock('@/services', () => ({
    useAuthCredentialsService: () => ({ userAuth: { fullname: 'Ana' }, removeCredentials: mockRemove, userCredentialsCurrent: null }),
}));
const mockOutbox = jest.fn();
jest.mock('@/services/outbox', () => ({ useOutboxItems: () => mockOutbox() }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const MenuScreen = require('../index').default;

beforeEach(() => {
    jest.clearAllMocks();
    mockOutbox.mockReturnValue([]);
});

function render() {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <MenuScreen />
            </ThemeProvider>,
        );
    });
    return tree;
}
const textsOf = (tree: TestRenderer.ReactTestRenderer) =>
    tree.root.findAll((n) => typeof n.props.children === 'string').map((n) => n.props.children as string);
const labels = () => textsOf(render());

it('com veículo associado: "Abastecer" aparece', () => {
    mockCtx.mockReturnValue({ context: { plate: 'ABC1D23', rechargeOnly: false }, isLoading: false, isError: false });
    expect(labels()).toContain('Abastecer');
});

it.each([
    ['sem veículo (422)', { context: undefined, isLoading: false, isError: true }],
    ['carregando', { context: undefined, isLoading: true, isError: false }],
    ['veículo elétrico', { context: { plate: 'EV1', rechargeOnly: true }, isLoading: false, isError: false }],
])('%s: "Abastecer" não aparece', (_n, ret) => {
    mockCtx.mockReturnValue(ret);
    expect(labels()).not.toContain('Abastecer');
});

describe('Sair com lançamentos na fila', () => {
    const ctx = { context: { plate: 'ABC1D23', rechargeOnly: false }, isLoading: false, isError: false };

    function abrirSair() {
        mockCtx.mockReturnValue(ctx);
        const tree = render();
        const sair = tree.root.find((n) => n.props.onPress && n.props.children?.props?.children === 'Sair');
        act(() => sair.props.onPress());
        return tree;
    }

    it('PENDING e FAILED: "serão enviados" conta só os PENDING; os FAILED têm frase própria; a saída não apaga a fila', () => {
        mockOutbox.mockReturnValue([{ kind: 'FUEL_ENTRY', status: 'PENDING' }, { kind: 'FUEL_ENTRY', status: 'PENDING' }, { kind: 'FUEL_ENTRY', status: 'FAILED' }]);
        const t = textsOf(abrirSair());
        expect(t).toContain('Há 2 abastecimento(s) ainda não enviado(s). Eles serão enviados quando você entrar de novo com esta conta.');
        expect(t).toContain('Há 1 abastecimento(s) não enviado(s) com erro; veja o histórico.');
        expect(mockRemove).not.toHaveBeenCalled();
    });

    it('só FAILED: não promete envio, aponta o histórico', () => {
        mockOutbox.mockReturnValue([{ kind: 'FUEL_ENTRY', status: 'FAILED' }, { kind: 'FUEL_ENTRY', status: 'FAILED' }]);
        const t = textsOf(abrirSair());
        expect(t).toContain('Há 2 abastecimento(s) não enviado(s) com erro; veja o histórico.');
        expect(t.filter((x) => x.includes('serão enviados'))).toEqual([]);
    });

    it('só PENDING: só a frase do envio', () => {
        mockOutbox.mockReturnValue([{ kind: 'FUEL_ENTRY', status: 'PENDING' }]);
        const t = textsOf(abrirSair());
        expect(t).toContain('Há 1 abastecimento(s) ainda não enviado(s). Eles serão enviados quando você entrar de novo com esta conta.');
        expect(t.filter((x) => x.includes('com erro'))).toEqual([]);
    });

    it('ações da rota na fila (com ou sem abastecimento): conta todas as PENDING, numa frase só', () => {
        mockOutbox.mockReturnValue([
            { kind: 'SERVICE_COMPLETION', status: 'PENDING' },
            { kind: 'ROUTING_COMPLETE', status: 'PENDING' },
            { kind: 'FUEL_ENTRY', status: 'PENDING' },
            { kind: 'SERVICE_START', status: 'FAILED' },
        ]);
        const t = textsOf(abrirSair());
        expect(t).toContain('Há 3 ações ainda não enviadas. Elas serão enviadas quando você entrar de novo com esta conta.');
        expect(t.filter((x) => x.includes('abastecimento(s) ainda não enviado(s)'))).toEqual([]);
    });

    it('uma ação da rota na fila: singular', () => {
        mockOutbox.mockReturnValue([{ kind: 'SERVICE_OCCURRENCE', status: 'PENDING' }]);
        const t = textsOf(abrirSair());
        expect(t).toContain('Há 1 ação ainda não enviada. Ela será enviada quando você entrar de novo com esta conta.');
    });

    it('sem pendência, a confirmação de sempre, sem aviso', () => {
        mockOutbox.mockReturnValue([]);
        const t = textsOf(abrirSair());
        expect(t).toContain('Deseja realmente sair?');
        expect(t.filter((x) => x.startsWith('Há '))).toEqual([]);
    });
});
