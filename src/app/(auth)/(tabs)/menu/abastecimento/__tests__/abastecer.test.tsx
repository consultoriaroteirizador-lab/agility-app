/**
 * Abastecer: foto obrigatória, número com vírgula vira número com ponto, um POST só com duplo toque, e sem
 * internet o que foi digitado fica na tela.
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
// O teste só lê e chama as props: o Input real arrasta máscara e teclado, o picker real arrasta a câmera.
jest.mock('@/components/Input/Input', () => ({ Input: () => null }));
jest.mock('@/components/MultiPhotoPicker', () => ({ MultiPhotoPicker: () => null }));

let mockUuidSeq = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `uuid-${++mockUuidSeq}` }));

const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));

const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));

// O modal real depende de ModalComponent; aqui ele só guarda as props para o teste tocar.
type ModalProps = { isVisible: boolean; title: string; text?: string; buttonActionTitle?: string; buttonCloseTitle?: string; onPress?: () => Promise<void> | void; onClose: () => void };
let mockModalProps: ModalProps | null = null;
jest.mock('@/components/Modal/Modal', () => ({
    __esModule: true,
    default: (props: ModalProps) => {
        mockModalProps = props;
        return null;
    },
}));

const mockCoords = jest.fn();
jest.mock('@/services/location/getCurrentCoords', () => ({ getCurrentCoords: () => mockCoords() }));

const mockCreate = jest.fn();
const mockEnqueue = jest.fn();
jest.mock('@/services/outbox', () => ({ useOutboxOwner: () => 't:u' }));
const mockRefetch = jest.fn();
type Ctx = { context: unknown; isLoading: boolean; isError: boolean; error: unknown; refetch: jest.Mock };
const mockUseContext = jest.fn<Ctx, []>();
jest.mock('@/domain/agility/fuelEntry', () => ({
    ...jest.requireActual('@/domain/agility/fuelEntry/fuelEntryForm'),
    ...jest.requireActual('@/domain/agility/fuelEntry/fuelEntryDisplay'),
    useFuelEntryContext: () => mockUseContext(),
    compressReceipt: async (p: { uri: string }) => `comprimida:${p.uri}`,
    enqueueFuelEntry: (...a: unknown[]) => mockEnqueue(...a),
    useCreateFuelEntry: () => ({ createFuelEntry: mockCreate, isPending: false }),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const AbastecerScreen = require('../index').default;

const CONTEXTO = { vehicleId: 'v1', plate: 'ABC1D23', defaultFuelType: 'DIESEL', lastOdometerKm: 48000, rechargeOnly: false, reimbursable: true };
// O que preencher() envia; o lançamento devolvido igual a isso é o caminho normal.
const IGUAL = { totalValue: 250, liters: 45.5, paidBy: 'COMPANY', odometerKm: 48210 };
const FOTO = { uri: 'file://nota.jpg', width: 3000, height: 4000 };
const FOTO_ODOMETRO = { uri: 'file://odometro.jpg', width: 3000, height: 4000 };

beforeEach(() => {
    jest.clearAllMocks();
    mockUuidSeq = 0;
    mockModalProps = null;
    mockUseContext.mockReturnValue({ context: CONTEXTO, isLoading: false, isError: false, error: null, refetch: mockRefetch });
    mockCoords.mockResolvedValue(undefined);
    mockEnqueue.mockResolvedValue(undefined);
});

function render() {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <AbastecerScreen />
            </ThemeProvider>,
        );
    });
    return tree;
}

const campo = (t: TestRenderer.ReactTestRenderer, title: string) =>
    t.root.findAll((n) => n.props.title === title && typeof n.props.onChangeText === 'function')[0];
const botao = (t: TestRenderer.ReactTestRenderer) => t.root.findAllByProps({ title: 'Enviar' })[0];
const pagador = (t: TestRenderer.ReactTestRenderer, label: string) =>
    t.root.findAll((n) => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function' && n.findAll((c) => c.props.children === label).length > 0)[0];
const temTexto = (t: TestRenderer.ReactTestRenderer, s: string) => t.root.findAll((n) => n.props.children === s).length > 0;

const picker = (t: TestRenderer.ReactTestRenderer, label: string) =>
    t.root.findAll((n) => n.props.label === label && typeof n.props.onPhotosChange === 'function')[0];

function preencher(t: TestRenderer.ReactTestRenderer, { foto = true, fotoOdometro = true } = {}) {
    act(() => {
        campo(t, 'Litros').props.onChangeText('45,5');
        t.root.findAll((n) => typeof n.props.onChangeCents === 'function')[0].props.onChangeCents(25000);
        campo(t, 'Odômetro do painel (km)').props.onChangeText('48.210');
        if (foto) picker(t, 'Foto da nota').props.onPhotosChange([FOTO]);
        if (fotoOdometro) picker(t, 'Foto do odômetro').props.onPhotosChange([FOTO_ODOMETRO]);
    });
}

it('mostra a placa fixa e o último odômetro como referência', () => {
    const t = render();
    expect(temTexto(t, 'ABC1D23')).toBe(true);
    expect(temTexto(t, 'Último registrado: 48.000 km')).toBe(true);
});

it('a foto só sai da câmera, uma só', () => {
    const t = render();
    for (const label of ['Foto da nota', 'Foto do odômetro']) {
        expect(picker(t, label).props.allowGallery).toBe(false);
        expect(picker(t, label).props.maxPhotos).toBe(1);
    }
});

it('sem foto do odômetro, Enviar fica desligado e diz por quê', () => {
    const t = render();
    preencher(t, { fotoOdometro: false });
    expect(botao(t).props.disabled).toBe(true);
    expect(temTexto(t, 'Tire a foto do odômetro para enviar')).toBe(true);
});

it('sem foto, Enviar fica desligado e diz por quê', () => {
    const t = render();
    preencher(t, { foto: false });
    expect(botao(t).props.disabled).toBe(true);
    expect(temTexto(t, 'Tire a foto da nota para enviar')).toBe(true);
});

it('envia litros e odômetro convertidos, e vai para Meus abastecimentos', async () => {
    mockCreate.mockResolvedValue({ ...IGUAL, odometerInconsistent: false, previousOdometerKm: 48000 });
    const t = render();
    preencher(t);
    await act(async () => {
        await botao(t).props.onPress();
    });
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate).toHaveBeenCalledWith({
        payload: { fuelType: 'DIESEL', liters: 45.5, totalValue: 250, odometerKm: 48210, fullTank: true, paidBy: 'COMPANY' },
        receiptUri: 'comprimida:file://nota.jpg',
        odometerUri: 'comprimida:file://odometro.jpg',
        idempotencyKey: expect.any(String),
        filledAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
    });
    expect(mockShowToast).toHaveBeenCalledWith({ message: 'Abastecimento registrado.', type: 'success' });
    expect(mockRouter.replace).toHaveBeenCalledWith('/menu/abastecimento/historico');
});

it('duplo toque em Enviar: um POST só', async () => {
    let resolver!: (v: unknown) => void;
    mockCreate.mockReturnValue(
        new Promise((r) => {
            resolver = r;
        }),
    );
    const t = render();
    preencher(t);
    await act(async () => {
        void botao(t).props.onPress();
        void botao(t).props.onPress();
        resolver({ ...IGUAL, odometerInconsistent: false, previousOdometerKm: null });
    });
    expect(mockCreate).toHaveBeenCalledTimes(1);
});

const SEM_REDE = { success: false, error: { message: 'Sem conexão com o servidor.', code: 'AU-000' } };
const TOAST_FILA = 'Sem internet: o abastecimento foi salvo e será enviado quando a conexão voltar.';

it('sem rede: salva na fila e vai para o histórico', async () => {
    mockCreate.mockRejectedValue(SEM_REDE);
    const t = render();
    preencher(t);
    await act(async () => {
        await botao(t).props.onPress();
    });
    const enviado = mockCreate.mock.calls[0][0];
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    // a mesma chave do envio que falhou (o back repete pela chave) e o mesmo instante do toque
    expect(mockEnqueue).toHaveBeenCalledWith(enviado, 't:u');
    expect(enviado.idempotencyKey).toBe('uuid-1');
    expect(mockShowToast).toHaveBeenCalledWith({ message: TOAST_FILA, type: 'success' });
    expect(mockRouter.replace).toHaveBeenCalledWith('/menu/abastecimento/historico');
});

it('sem rede: o filledAt é gerado uma vez por toque e a chave troca depois de enfileirar', async () => {
    mockCreate.mockRejectedValueOnce(SEM_REDE);
    mockCreate.mockResolvedValue({ ...IGUAL, odometerInconsistent: false, previousOdometerKm: null });
    const t = render();
    preencher(t);
    await act(async () => {
        await botao(t).props.onPress();
    });
    await act(async () => {
        await botao(t).props.onPress();
    });
    expect(mockEnqueue.mock.calls[0][0].filledAt).toBe(mockCreate.mock.calls[0][0].filledAt);
    expect(mockCreate.mock.calls[1][0].idempotencyKey).not.toBe('uuid-1');
});

it('timeout também vai para a fila', async () => {
    mockCreate.mockRejectedValue({ success: false, error: { message: 'A requisição demorou demais.', code: 'AU-000', timeout: true } });
    const t = render();
    preencher(t);
    await act(async () => {
        await botao(t).props.onPress();
    });
    expect(mockEnqueue).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledWith({ message: TOAST_FILA, type: 'success' });
    expect(mockRouter.replace).toHaveBeenCalledWith('/menu/abastecimento/historico');
});

it('4xx continua no formulário, sem fila', async () => {
    mockCreate.mockRejectedValue({ success: false, error: { message: 'Litros acima do tanque.', code: 'BAD_REQUEST' }, response: { status: 400 } });
    const t = render();
    preencher(t);
    await act(async () => {
        await botao(t).props.onPress();
    });
    expect(mockEnqueue).not.toHaveBeenCalled();
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(campo(t, 'Litros').props.value).toBe('45,5');
});

it('sem rede e a fila falha (disco cheio): o formulário fica, com o erro na tela', async () => {
    mockCreate.mockRejectedValue(SEM_REDE);
    mockEnqueue.mockRejectedValue(new Error('disco cheio'));
    const t = render();
    preencher(t);
    await act(async () => {
        await botao(t).props.onPress();
    });
    expect(mockRouter.replace).not.toHaveBeenCalled();
    expect(mockShowToast).not.toHaveBeenCalledWith({ message: TOAST_FILA, type: 'success' });
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    expect(campo(t, 'Litros').props.value).toBe('45,5');
});

it('recusa do back: a frase de cada campo no toast', async () => {
    mockCreate.mockRejectedValue({
        success: false,
        error: {
            message: 'Um ou mais campos estão com erros de validação',
            code: 'BAD_REQUEST',
            validationErrors: [{ field: 'x', message: 'Litros acima do tanque.' }],
        },
    });
    const t = render();
    preencher(t);
    await act(async () => {
        await botao(t).props.onPress();
    });
    expect(mockShowToast).toHaveBeenCalledWith({ message: 'Litros acima do tanque.', type: 'error' });
});

it('odômetro abaixo do anterior: o toast avisa a revisão', async () => {
    mockCreate.mockResolvedValue({ ...IGUAL, odometerInconsistent: true, previousOdometerKm: 50000 });
    const t = render();
    preencher(t);
    await act(async () => {
        await botao(t).props.onPress();
    });
    expect(mockShowToast).toHaveBeenCalledWith({
        message: 'Abastecimento registrado, mas o odômetro está abaixo do último (50.000 km). A central vai revisar.',
        type: 'success',
    });
});

it('veículo flex (sem combustível sugerido): obriga a escolher', () => {
    mockUseContext.mockReturnValue({
        context: { ...CONTEXTO, defaultFuelType: null },
        isLoading: false,
        isError: false,
        error: null,
        refetch: mockRefetch,
    });
    const t = render();
    preencher(t);
    expect(botao(t).props.disabled).toBe(true);
    expect(temTexto(t, 'Escolha o combustível')).toBe(true);
});

it('sem veículo (422): a frase do back e Tentar novamente', () => {
    mockUseContext.mockReturnValue({
        context: undefined,
        isLoading: false,
        isError: true,
        refetch: mockRefetch,
        error: {
            success: false,
            error: { message: 'Você não tem veículo associado. Fale com a central.', code: 'UNPROCESSABLE_ENTITY', validationErrors: [] },
        },
    });
    const t = render();
    expect(temTexto(t, 'Você não tem veículo associado. Fale com a central.')).toBe(true);
    act(() => {
        t.root.findAllByProps({ testID: 'abastecer-contexto-erro' })[0].props.onPress();
    });
    expect(mockRefetch).toHaveBeenCalled();
});

const AVISO_REEMBOLSO = 'Vira um pedido de reembolso, aprovado pela central.';

it('a chave nasce ao montar, repete no segundo toque depois de erro do servidor e troca depois do sucesso', async () => {
    mockCreate.mockRejectedValueOnce({ success: false, error: { message: 'Erro interno', code: 'N/A' }, response: { status: 503 } });
    mockCreate.mockResolvedValue({ ...IGUAL, odometerInconsistent: false, previousOdometerKm: null });
    const t = render();
    preencher(t);
    await act(async () => {
        await botao(t).props.onPress();
    });
    await act(async () => {
        await botao(t).props.onPress();
    });
    await act(async () => {
        await botao(t).props.onPress();
    });
    const chaves = mockCreate.mock.calls.map((c) => c[0].idempotencyKey);
    expect(chaves[0]).toBe('uuid-1');
    expect(chaves[1]).toBe('uuid-1');
    expect(chaves[2]).not.toBe('uuid-1');
});

it('com "Eu" e reimbursable, avisa que vira pedido de reembolso', () => {
    const t = render();
    expect(temTexto(t, AVISO_REEMBOLSO)).toBe(false);
    act(() => pagador(t, 'Eu').props.onPress());
    expect(temTexto(t, AVISO_REEMBOLSO)).toBe(true);
    act(() => pagador(t, 'Empresa').props.onPress());
    expect(temTexto(t, AVISO_REEMBOLSO)).toBe(false);
});

it('reimbursable false: nem com "Eu" o aviso aparece', () => {
    mockUseContext.mockReturnValue({ context: { ...CONTEXTO, reimbursable: false }, isLoading: false, isError: false, error: null, refetch: mockRefetch });
    const t = render();
    act(() => pagador(t, 'Eu').props.onPress());
    expect(temTexto(t, AVISO_REEMBOLSO)).toBe(false);
});

it('lancamento devolvido com dados diferentes do envio (replay da chave): avisa e segue o fluxo', async () => {
    mockCreate.mockResolvedValue({ ...IGUAL, liters: 30, odometerInconsistent: false, previousOdometerKm: 48000 });
    const t = render();
    preencher(t);
    await act(async () => {
        await botao(t).props.onPress();
    });
    expect(mockShowToast).toHaveBeenCalledWith({
        message: 'Este abastecimento já tinha sido registrado com os dados do primeiro envio. Confira em Meus abastecimentos.',
        type: 'success',
    });
    expect(mockShowToast).not.toHaveBeenCalledWith({ message: 'Abastecimento registrado.', type: 'success' });
    expect(mockRouter.replace).toHaveBeenCalledWith('/menu/abastecimento/historico');
});

describe('valor total e preco por litro', () => {
    const textos = (t: TestRenderer.ReactTestRenderer) => t.root.findAll((n) => typeof n.props.children === 'string').map((n) => n.props.children as string);
    const nbsp = (s: string) => s.replace(/ /g, ' ');
    const temFrase = (t: TestRenderer.ReactTestRenderer, s: string) => textos(t).some((x) => nbsp(x) === s);
    const preencherValor = (t: TestRenderer.ReactTestRenderer, litros: string, cents: number) =>
        act(() => {
            campo(t, 'Litros').props.onChangeText(litros);
            t.root.findAll((n) => typeof n.props.onChangeCents === 'function')[0].props.onChangeCents(cents);
        });
    const AVISO = 'parece fora do normal. Confira se digitou o valor total pago.';

    it('o rotulo e "Valor total pago"', () => {
        const t = render();
        expect(temTexto(t, 'Valor total pago')).toBe(true);
        expect(temTexto(t, 'Valor total')).toBe(false);
    });

    it('em faixa: mostra o preco por litro, sem aviso', () => {
        const t = render();
        preencherValor(t, '50', 31250);
        expect(temFrase(t, 'R$ 6,25 por litro')).toBe(true);
        expect(textos(t).some((x) => x.includes(AVISO))).toBe(false);
    });

    it('sem litros: nenhuma linha de preco por litro', () => {
        const t = render();
        preencherValor(t, '', 31250);
        expect(textos(t).some((x) => x.includes('por litro'))).toBe(false);
    });

    it('fora da faixa: a linha vira o aviso', () => {
        const t = render();
        preencherValor(t, '50', 625);
        expect(temFrase(t, `R$ 0,13 por litro ${AVISO}`)).toBe(true);
    });

    it('fora da faixa: Enviar pede confirmacao e nao envia; Corrigir cancela', async () => {
        const t = render();
        preencher(t);
        preencherValor(t, '50', 625);
        await act(async () => {
            await botao(t).props.onPress();
        });
        expect(mockCreate).not.toHaveBeenCalled();
        const m = mockModalProps!;
        expect(m.isVisible).toBe(true);
        expect(m.title).toBe('Confira o valor');
        expect(nbsp(m.text!)).toBe('O preço por litro ficou em R$ 0,13. O campo é o valor total pago, não o preço do litro.');
        expect(m.buttonActionTitle).toBe('Enviar assim mesmo');
        expect(m.buttonCloseTitle).toBe('Corrigir');
        act(() => m.onClose());
        expect(mockModalProps!.isVisible).toBe(false);
        expect(mockCreate).not.toHaveBeenCalled();
    });

    it('"Enviar assim mesmo" envia uma vez, com a mesma chave do reenvio', async () => {
        mockCreate.mockRejectedValueOnce({ success: false, error: { message: 'Erro interno', code: 'N/A' }, response: { status: 503 } });
        mockCreate.mockResolvedValue({ totalValue: 6.25, liters: 50, paidBy: 'COMPANY', odometerKm: 48210, odometerInconsistent: false, previousOdometerKm: null });
        const t = render();
        preencher(t);
        preencherValor(t, '50', 625);
        await act(async () => {
            await botao(t).props.onPress();
        });
        await act(async () => {
            await mockModalProps!.onPress!();
        });
        expect(mockCreate).toHaveBeenCalledTimes(1);
        expect(mockModalProps!.isVisible).toBe(false);
        await act(async () => {
            await botao(t).props.onPress();
        });
        await act(async () => {
            await mockModalProps!.onPress!();
        });
        expect(mockCreate).toHaveBeenCalledTimes(2);
        expect(mockCreate.mock.calls[1][0].idempotencyKey).toBe(mockCreate.mock.calls[0][0].idempotencyKey);
    });

    it('em faixa: sem confirmacao, envia direto', async () => {
        mockCreate.mockResolvedValue({ ...IGUAL, odometerInconsistent: false, previousOdometerKm: null });
        const t = render();
        preencher(t);
        await act(async () => {
            await botao(t).props.onPress();
        });
        expect(mockModalProps?.isVisible ?? false).toBe(false);
        expect(mockCreate).toHaveBeenCalledTimes(1);
    });
});

describe('F3: veículo L/h e posição no envio', () => {
    const CONTEXTO_LH = { ...CONTEXTO, efficiencyType: 'L_H', lastOdometerKm: null, lastHourMeter: 1000 };

    it('veículo L/h: pede o horímetro do painel, com o último registrado, e a foto do horímetro', () => {
        mockUseContext.mockReturnValue({ context: CONTEXTO_LH, isLoading: false, isError: false, error: null, refetch: mockRefetch });
        const t = render();
        expect(campo(t, 'Horímetro do painel (h)')).toBeDefined();
        expect(campo(t, 'Odômetro do painel (km)')).toBeUndefined();
        expect(temTexto(t, 'Último registrado: 1.000 h')).toBe(true);
        expect(picker(t, 'Foto do horímetro')).toBeDefined();
    });

    it('veículo L/h: envia o horímetro e a posição do celular', async () => {
        mockUseContext.mockReturnValue({ context: CONTEXTO_LH, isLoading: false, isError: false, error: null, refetch: mockRefetch });
        mockCoords.mockResolvedValue({ latitude: -23.5, longitude: -46.7, accuracy: 12 });
        mockCreate.mockResolvedValue({ totalValue: 250, liters: 45.5, paidBy: 'COMPANY', odometerKm: null, hourMeter: 1010.5 });
        const t = render();
        act(() => {
            campo(t, 'Litros').props.onChangeText('45,5');
            t.root.findAll((n) => typeof n.props.onChangeCents === 'function')[0].props.onChangeCents(25000);
            campo(t, 'Horímetro do painel (h)').props.onChangeText('1010,5');
            picker(t, 'Foto da nota').props.onPhotosChange([FOTO]);
            picker(t, 'Foto do horímetro').props.onPhotosChange([FOTO_ODOMETRO]);
        });
        await act(async () => {
            await botao(t).props.onPress();
        });
        const arg = mockCreate.mock.calls[0][0];
        expect(arg.payload).toMatchObject({ hourMeter: 1010.5 });
        expect(arg.payload).not.toHaveProperty('odometerKm');
        expect(arg.coords).toEqual({ latitude: -23.5, longitude: -46.7 });
    });

    it('sem GPS: envia mesmo assim, sem posição', async () => {
        mockCreate.mockResolvedValue({ ...IGUAL, odometerInconsistent: false, previousOdometerKm: 48000 });
        const t = render();
        preencher(t);
        await act(async () => {
            await botao(t).props.onPress();
        });
        expect(mockCreate).toHaveBeenCalledTimes(1);
        expect(mockCreate.mock.calls[0][0].coords).toBeUndefined();
    });
});
