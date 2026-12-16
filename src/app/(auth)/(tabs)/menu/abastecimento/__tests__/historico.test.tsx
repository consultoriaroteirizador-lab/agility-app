/**
 * Meus abastecimentos: data em São Paulo, litros e valor em pt-BR, a marca de odômetro e o anulado pela
 * central; erro na primeira página nunca vira "nenhum abastecimento".
 */
import React from 'react';

import { ThemeProvider } from '@shopify/restyle';
import TestRenderer, { act } from 'react-test-renderer';

import { theme } from '@/theme';
import { formatCurrency } from '@/utils/formatCurrency';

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
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));

const mockOutboxItems = jest.fn();
const mockDiscard = jest.fn();
const mockDeleteFiles = jest.fn();
const mockRequestDrain = jest.fn();
jest.mock('@/services/outbox', () => ({
    useOutboxItems: () => mockOutboxItems(),
    getOutboxStore: () => ({ discard: mockDiscard }),
    deleteOutboxFiles: (id: string) => mockDeleteFiles(id),
    requestOutboxDrain: () => mockRequestDrain(),
    // O descarte de verdade, sobre a store e as fotos falsas abaixo.
    discardOutboxItem: (id: string) => jest.requireActual('@/services/outbox/discardOutboxItem').discardOutboxItem(id),
}));
jest.mock('@/services/outbox/getOutboxStore', () => ({ getOutboxStore: () => ({ discard: mockDiscard }) }));
jest.mock('@/services/outbox/outboxFiles', () => ({ deleteOutboxFiles: (id: string) => mockDeleteFiles(id) }));

const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));

const mockList = jest.fn();
jest.mock('@/domain/agility/fuelEntry', () => ({
    ...jest.requireActual('@/domain/agility/fuelEntry/fuelEntryDisplay'),
    ...jest.requireActual('@/domain/agility/fuelEntry/fuelEntryPending'),
    useInfiniteMyFuelEntries: () => mockList(),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const HistoricoScreen = require('../historico').default;

const base = {
    isLoading: false,
    isError: false,
    isFetchNextPageError: false,
    hasNextPage: false,
    isFetchingNextPage: false,
    loadMore: jest.fn(),
    refetch: jest.fn(),
    isRefreshing: false,
};
const linha = {
    id: 'e1',
    vehiclePlate: 'ABC1D23',
    filledAt: '2026-10-08T17:30:00.000Z',
    fuelType: 'DIESEL',
    liters: 45.5,
    totalValue: 250,
    odometerKm: 48210,
    previousOdometerKm: 50000,
    odometerInconsistent: true,
    paidBy: 'COMPANY',
    status: 'ACTIVE',
    voidReason: null,
    reimbursement: null,
};

beforeEach(() => {
    jest.clearAllMocks();
    mockOutboxItems.mockReturnValue([]);
});

function render() {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <HistoricoScreen />
            </ThemeProvider>,
        );
    });
    return tree;
}

function textos() {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <HistoricoScreen />
            </ThemeProvider>,
        );
    });
    return tree.root.findAll((n) => typeof n.props.children === 'string').map((n) => n.props.children as string);
}

it('linha com data em São Paulo, litros, valor e a marca de inconsistência', () => {
    mockList.mockReturnValue({ ...base, items: [linha] });
    const t = textos();
    expect(t).toContain('08/10/2026 14:30');
    expect(t).toContain('Diesel · 45,5 L');
    expect(formatCurrency(250, true)).toMatch(/^R\$\s250,00$/);
    expect(t).toContain(formatCurrency(250, true));
    expect(t).toContain('Odômetro abaixo do anterior (50.000 km): a central vai revisar.');
});

it('anulado pela central aparece como anulado, com o motivo', () => {
    mockList.mockReturnValue({ ...base, items: [{ ...linha, odometerInconsistent: false, status: 'VOIDED', voidReason: 'Nota duplicada' }] });
    expect(textos()).toContain('Anulado pela central: Nota duplicada');
});

it('vazio: diz que não há abastecimento', () => {
    mockList.mockReturnValue({ ...base, items: [] });
    expect(textos()).toContain('Nenhum abastecimento registrado ainda.');
});

it('erro na primeira página: pede para tentar de novo, nunca mostra a lista vazia', () => {
    mockList.mockReturnValue({ ...base, items: [], isError: true });
    const t = textos();
    expect(t).toContain('Não foi possível carregar seus abastecimentos.');
    expect(t).not.toContain('Nenhum abastecimento registrado ainda.');
});

it('mostra a situação do reembolso quando existe, e nada quando é nulo', () => {
    mockList.mockReturnValue({
        ...base,
        items: [{ ...linha, odometerInconsistent: false, reimbursement: { status: 'A_APROVAR', requestedAmountCents: 25000, approvedAmountCents: null, reason: null, decidedAt: null } }],
    });
    expect(textos()).toContain('Reembolso aguardando aprovação');
    mockList.mockReturnValue({ ...base, items: [{ ...linha, odometerInconsistent: false }] });
    expect(textos().filter((x) => x.startsWith('Reembolso'))).toEqual([]);
});

const fila = (over: object = {}) => ({
    id: 'k1',
    kind: 'FUEL_ENTRY',
    owner: 't:u',
    payload: { payload: { fuelType: 'DIESEL', liters: 30, totalValue: 180 }, idempotencyKey: 'k1', filledAt: '2026-10-09T12:00:00.000Z' },
    files: ['file:///a.jpg', 'file:///b.jpg'],
    status: 'PENDING',
    attempts: 0,
    lastError: null,
    createdAt: 1,
    ...over,
});

describe('pendências da fila', () => {
    it('PENDING aparece no topo, acima da lista do servidor, com litros e valor', () => {
        mockList.mockReturnValue({ ...base, items: [linha] });
        mockOutboxItems.mockReturnValue([fila()]);
        const t = textos();
        expect(t).toContain('Aguardando envio');
        expect(t).toContain('Diesel · 30 L');
        expect(t).toContain(formatCurrency(180, true));
        expect(t.indexOf('Aguardando envio')).toBeLessThan(t.indexOf('08/10/2026 14:30'));
        expect(t).not.toContain('Descartar');
    });

    it('com a fila cheia e o servidor vazio, não diz "nenhum abastecimento"', () => {
        mockList.mockReturnValue({ ...base, items: [] });
        mockOutboxItems.mockReturnValue([fila()]);
        expect(textos()).not.toContain('Nenhum abastecimento registrado ainda.');
    });

    it('FAILED mostra o motivo e Descartar remove a linha e as fotos', async () => {
        mockList.mockReturnValue({ ...base, items: [linha] });
        mockOutboxItems.mockReturnValue([fila({ status: 'FAILED', lastError: 'Odômetro inválido' })]);
        const tree = render();
        const t = tree.root.findAll((n) => typeof n.props.children === 'string').map((n) => n.props.children as string);
        expect(t).toContain('Não enviado: Odômetro inválido');
        expect(t).toContain('Descartar');
        expect(t).not.toContain('Aguardando envio');
        await act(async () => {
            tree.root.findByProps({ testID: 'descartar-k1' }).props.onPress();
        });
        expect(mockDiscard).toHaveBeenCalledWith('k1');
        expect(mockDeleteFiles).toHaveBeenCalledWith('k1');
    });

    it('payload nulo ou de formato antigo não derruba a tela: linha sem detalhes, com Descartar', async () => {
        mockList.mockReturnValue({ ...base, items: [linha] });
        mockOutboxItems.mockReturnValue([fila({ id: 'n1', payload: null }), fila({ id: 'o1', payload: { foo: 1 } })]);
        const tree = render();
        const t = tree.root.findAll((n) => typeof n.props.children === 'string').map((n) => n.props.children as string);
        expect(new Set(t).has('Lançamento sem detalhes')).toBe(true);
        expect(tree.root.findAllByProps({ testID: 'descartar-n1' }).length).toBeGreaterThan(0);
        expect(tree.root.findAllByProps({ testID: 'descartar-o1' }).length).toBeGreaterThan(0);
        expect(t).toContain('08/10/2026 14:30');
        await act(async () => {
            tree.root.findByProps({ testID: 'descartar-n1' }).props.onPress();
        });
        expect(mockDiscard).toHaveBeenCalledWith('n1');
        expect(mockDeleteFiles).toHaveBeenCalledWith('n1');
    });

    it('combustível desconhecido não vira "undefined"', () => {
        mockList.mockReturnValue({ ...base, items: [] });
        mockOutboxItems.mockReturnValue([fila({ payload: { payload: { fuelType: 'HIDROGENIO', liters: 1, totalValue: 2 }, filledAt: '2026-10-09T12:00:00.000Z' } })]);
        const t = textos();
        expect(t.some((x) => x.includes('undefined'))).toBe(false);
        expect(t).toContain('Lançamento sem detalhes');
    });

    it('falha ao apagar a linha da fila avisa o motorista e permite tentar de novo', async () => {
        mockList.mockReturnValue({ ...base, items: [] });
        mockOutboxItems.mockReturnValue([fila({ status: 'FAILED', lastError: 'x' })]);
        mockDiscard.mockRejectedValueOnce(new Error('sqlite'));
        const tree = render();
        await act(async () => {
            tree.root.findByProps({ testID: 'descartar-k1' }).props.onPress();
        });
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Não foi possível descartar. Tente de novo.', type: 'error' });
        expect(mockDeleteFiles).not.toHaveBeenCalled();
        await act(async () => {
            tree.root.findByProps({ testID: 'descartar-k1' }).props.onPress();
        });
        expect(mockDeleteFiles).toHaveBeenCalledWith('k1');
    });

    it('falha ao apagar as fotos, depois de a linha sair, não vira erro para o motorista', async () => {
        mockList.mockReturnValue({ ...base, items: [] });
        mockOutboxItems.mockReturnValue([fila({ status: 'FAILED', lastError: 'x' })]);
        mockDeleteFiles.mockRejectedValueOnce(new Error('fs'));
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        const tree = render();
        await act(async () => {
            tree.root.findByProps({ testID: 'descartar-k1' }).props.onPress();
        });
        warn.mockRestore();
        expect(mockDiscard).toHaveBeenCalledWith('k1');
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('segundo toque com o descarte em andamento é ignorado', async () => {
        mockList.mockReturnValue({ ...base, items: [] });
        mockOutboxItems.mockReturnValue([fila({ status: 'FAILED', lastError: 'x' })]);
        let release!: () => void;
        mockDiscard.mockReturnValueOnce(new Promise<void>((r) => (release = r)));
        const tree = render();
        const press = tree.root.findByProps({ testID: 'descartar-k1' }).props.onPress;
        await act(async () => {
            press();
            press();
        });
        expect(mockDiscard).toHaveBeenCalledTimes(1);
        await act(async () => release());
    });

    it('sem fila, a tela é a de antes', () => {
        mockList.mockReturnValue({ ...base, items: [linha] });
        const t = textos();
        expect(t).not.toContain('Aguardando envio');
        expect(t).toContain('08/10/2026 14:30');
    });

    it('carregando a primeira página: as pendências já aparecem', () => {
        mockList.mockReturnValue({ ...base, items: [], isLoading: true });
        mockOutboxItems.mockReturnValue([fila(), fila({ id: 'k2', status: 'FAILED', lastError: 'Odômetro inválido' })]);
        const t = textos();
        expect(t).toContain('Aguardando envio');
        expect(t).toContain('Não enviado: Odômetro inválido');
        expect(t).toContain('Diesel · 30 L');
    });

    it('puxar para atualizar também tenta enviar a fila', () => {
        mockList.mockReturnValue({ ...base, items: [linha] });
        mockOutboxItems.mockReturnValue([fila()]);
        const tree = render();
        const refresh = tree.root.find((n) => typeof n.props.onRefresh === 'function');
        act(() => refresh.props.onRefresh());
        expect(mockRequestDrain).toHaveBeenCalledTimes(1);
        expect(base.refetch).toHaveBeenCalledTimes(1);
    });
});
