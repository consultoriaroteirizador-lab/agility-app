/**
 * Task 11: sem rede o insucesso vai para a fila (SERVICE_OCCURRENCE, o corpo do POST /services/:id/occurrence) e a
 * tela segue como em sucesso. A foto que não subiu vai do aparelho. Online, a navegação não espera o refetch.
 */
import React from 'react';

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { settleRouteAction, trackPendingRouteAction } from '@/services/offline/localProjection';

// Sem JSX nas fábricas: o React Compiler injetaria o cache `_c`, que o jest.mock recusa.
let mockButtons: Record<string, { disabled?: boolean; onPress?: () => unknown }> = {};
jest.mock('@/components', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    const casca = (props: { children?: unknown; title?: unknown }) => createElement(View, null, props.title, props.children);
    return {
        ActivityIndicator: () => null,
        Box: casca,
        Button: (props: { title: string; disabled?: boolean; onPress?: () => unknown }) => {
            mockButtons[props.title] = props;
            return null;
        },
        Input: () => null,
        ScreenBase: casca,
        ServiceFlowTheme: casca,
        Text: casca,
        TouchableOpacityBox: (props: Record<string, unknown>) => createElement(View, props),
    };
});
jest.mock('@/components/Button/ButtonBack', () => ({ ButtonBack: () => null }));
jest.mock('expo-image-picker', () => ({
    MediaTypeOptions: { Images: 'Images' },
    requestCameraPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
    requestMediaLibraryPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted' }),
}));
jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({ id: 'rota-1', pid: 'svc-1' }) }));
const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));
jest.mock('@/services/storage/occurrenceReasonsStorage', () => ({ loadOccurrenceReasonsMirror: jest.fn() }));
jest.mock('@/services/storage/paradaDraftStorage', () => ({ clearParadaDraft: jest.fn() }));
jest.mock('@/domain/agility/service/serviceService', () => ({ serviceService: { clearDraft: jest.fn() } }));
jest.mock('@/domain/agility/order-occurrence-reason/useCase', () => ({
    useFindOccurrenceReasons: () => ({ reasons: [{ id: 'm1', name: 'Cliente ausente' }], isLoading: false, isError: false }),
}));

const mockRegisterAsync = jest.fn();
let mockOccurrenceOptions: { onSuccess?: (r: unknown) => Promise<void>; onError?: (e: unknown) => void } = {};
jest.mock('@/domain/agility/service/useCase', () => ({
    useFindOneService: () => ({ service: { id: 'svc-1', serviceType: 'DELIVERY', routingId: 'rota-1' }, isLoading: false }),
    useFindServicesByRoutingId: () => ({ services: [] }),
    useGetServiceDraft: () => ({ draft: null }),
    useRegisterOccurrence: (opts: typeof mockOccurrenceOptions) => {
        mockOccurrenceOptions = opts;
        return { registerOccurrence: jest.fn(), registerOccurrenceAsync: mockRegisterAsync, isLoading: false };
    },
}));
jest.mock('../../../../_utils', () => ({ resolvePedidosDaParada: () => [] }));
jest.mock('@/services/location/getCurrentCoords', () => ({
    getCurrentCoords: jest.fn().mockResolvedValue({ latitude: -23.5, longitude: -46.6, accuracy: 12 }),
}));
const mockNavegar = jest.fn();
jest.mock('../../_hooks/useDestinoAposNota', () => ({ useDestinoAposNota: () => mockNavegar }));
const mockClearEverywhere = jest.fn();
jest.mock('../../_utils/paradaDraftCleanup', () => ({ clearParadaDraftEverywhere: (...a: unknown[]) => mockClearEverywhere(...a) }));
jest.mock('../../_hooks/useStampedCapture', () => ({
    stampFlowFor: () => 'entrega',
    useStampedCapture: () => ({ enabled: false, processCapture: null, canvas: null }),
}));

const mockClearDraft = jest.fn();
// A foto que não subiu: 'offline' (tirada sem rede) ou 'failed' (a subida foi recusada; o caminho online é tentado).
let mockLocalStatus: 'offline' | 'failed' = 'offline';
jest.mock('../../_hooks/useInsucessoDraft', () => ({
    useInsucessoDraft: () => ({
        selectedReason: 'm1',
        setSelectedReason: jest.fn(),
        notes: 'Portão fechado',
        setNotes: jest.fn(),
        photos: [
            { uri: 'file://subiu.jpg', __s3Url: 'services/k0.jpg', __uploadStatus: 'uploaded' },
            { uri: 'file://local.jpg', __localUri: 'file://local.jpg', __uploadStatus: mockLocalStatus },
        ],
        addPhotos: jest.fn(),
        removePhoto: jest.fn(),
        retryPhotoUpload: jest.fn(),
        clearDraft: mockClearDraft,
        getUploadedPhotoUrls: () => ['services/k0.jpg'],
    }),
}));

const mockQueue = jest.fn();
jest.mock('@/services/offline/useQueueRouteAction', () => ({ useQueueRouteAction: () => mockQueue }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const FalhaScreen = require('../index').default;

const ERRO_DE_REDE = { success: false, error: { message: 'Sem conexão', code: 'AU-000' } };

let queryClient: QueryClient;

async function render() {
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(
            <QueryClientProvider client={queryClient}>
                <FalhaScreen />
            </QueryClientProvider>,
        );
    });
    return tree;
}

async function registrar() {
    await act(async () => {
        await mockButtons['Registrar insucesso'].onPress?.();
    });
}

beforeEach(() => {
    mockButtons = {};
    mockLocalStatus = 'offline';
    queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
    mockQueue.mockResolvedValue(undefined);
    mockClearDraft.mockResolvedValue(undefined);
    mockClearEverywhere.mockResolvedValue(undefined);
});

afterEach(() => {
    onlineManager.setOnline(true);
    queryClient.clear();
    jest.useRealTimers();
    jest.clearAllMocks();
});

const ESPERADO = {
    kind: 'SERVICE_OCCURRENCE',
    routingId: 'rota-1',
    serviceId: 'svc-1',
    payload: {
        occurrenceReasonId: 'm1',
        note: 'Portão fechado',
        photoProof: ['services/k0.jpg'],
        latitude: -23.5,
        longitude: -46.6,
        accuracy: 12,
    },
    localFiles: [{ field: 'photoProof', uris: ['file://local.jpg'] }],
    occurredAt: expect.any(String),
};

it('offline: enfileira SERVICE_OCCURRENCE (com a foto do aparelho), limpa o rascunho e navega como em sucesso', async () => {
    jest.useFakeTimers();
    onlineManager.setOnline(false);
    const tree = await render();

    await registrar();
    await act(async () => {
        jest.advanceTimersByTime(600);
    });

    expect(mockRegisterAsync).not.toHaveBeenCalled();
    expect(mockQueue).toHaveBeenCalledWith(ESPERADO);
    expect(mockClearDraft).toHaveBeenCalled();
    expect(mockClearEverywhere).toHaveBeenCalledWith('svc-1', expect.anything());
    expect(mockNavegar).toHaveBeenCalled();
    expect(mockShowToast).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    act(() => tree.unmount());
}, 30000);

it('online com foto que ficou no aparelho sem rede: o insucesso vai pela fila (que sobe a foto), sem chamar a API', async () => {
    const tree = await render();

    await registrar();

    expect(mockRegisterAsync).not.toHaveBeenCalled();
    expect(mockQueue).toHaveBeenCalledWith(ESPERADO);
    act(() => tree.unmount());
});

it('online, mas o registro falha por rede: enfileira, sem toast de erro', async () => {
    mockLocalStatus = 'failed';
    mockRegisterAsync.mockImplementation(async () => {
        mockOccurrenceOptions.onError?.(ERRO_DE_REDE);
        throw ERRO_DE_REDE;
    });
    const tree = await render();

    await registrar();

    expect(mockRegisterAsync).toHaveBeenCalledTimes(1);
    expect(mockQueue).toHaveBeenCalledWith(ESPERADO);
    expect(mockShowToast).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    act(() => tree.unmount());
});

it('online com ação anterior desta rota na fila: o insucesso vai para a fila atrás dela, sem chamar a API', async () => {
    trackPendingRouteAction(queryClient, 'fila-1', { kind: 'SERVICE_START', routingId: 'rota-1', serviceId: 'svc-0' });
    try {
        const tree = await render();
        await registrar();
        expect(mockRegisterAsync).not.toHaveBeenCalled();
        expect(mockQueue).toHaveBeenCalledWith(ESPERADO);
        act(() => tree.unmount());
    } finally {
        settleRouteAction(queryClient, 'fila-1');
    }
});

it('o registro cai por rede depois do timeout: a hora do fato é a do toque em "Registrar insucesso"', async () => {
    mockLocalStatus = 'failed';
    jest.useFakeTimers({ now: new Date('2026-12-16T12:00:00.000Z'), doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask', 'setInterval'] });
    mockRegisterAsync.mockImplementation(async () => {
        jest.setSystemTime(new Date('2026-12-16T12:01:00.000Z'));
        mockOccurrenceOptions.onError?.(ERRO_DE_REDE);
        throw ERRO_DE_REDE;
    });
    const tree = await render();
    await registrar();
    expect(mockQueue).toHaveBeenCalledWith({ ...ESPERADO, occurredAt: '2026-12-16T12:00:00.000Z' });
    act(() => tree.unmount());
});

it('online, recusa do servidor: não enfileira e mostra o erro de hoje', async () => {
    mockLocalStatus = 'failed';
    const recusa = { success: false, error: { message: 'Motivo inválido', code: 'X' }, response: { status: 400 } };
    mockRegisterAsync.mockImplementation(async () => {
        mockOccurrenceOptions.onError?.(recusa);
        throw recusa;
    });
    const tree = await render();

    await registrar();

    expect(mockQueue).not.toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    act(() => tree.unmount());
});

it('online, sucesso: a navegação não espera o refetch da lista (a rede pode cair logo depois)', async () => {
    jest.useFakeTimers();
    const tree = await render();
    jest.spyOn(queryClient, 'refetchQueries').mockReturnValue(new Promise<void>(() => undefined));

    await act(async () => {
        void mockOccurrenceOptions.onSuccess?.({ result: { occurrenceOutcome: 'FAILED' } });
    });
    await act(async () => {
        jest.advanceTimersByTime(5000);
    });
    await act(async () => {
        jest.advanceTimersByTime(600);
    });

    expect(mockNavegar).toHaveBeenCalled();
    act(() => tree.unmount());
});
