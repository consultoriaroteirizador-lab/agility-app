/**
 * Sem rede, os motivos de insucesso vêm do espelho do aparelho. A query precisa falhar (networkMode 'always'):
 * pausada, ela nunca dava erro, o espelho não era lido e o motorista não conseguia registrar o insucesso.
 */
import React from 'react';

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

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
const mockLoadMirror = jest.fn();
jest.mock('@/services/storage/occurrenceReasonsStorage', () => ({
    loadOccurrenceReasonsMirror: (...a: unknown[]) => mockLoadMirror(...a),
    saveOccurrenceReasonsMirror: jest.fn(),
}));
const mockFindAllActive = jest.fn();
jest.mock('@/domain/agility/order-occurrence-reason/orderOccurrenceReasonService', () => ({
    orderOccurrenceReasonService: { findAllActive: (...a: unknown[]) => mockFindAllActive(...a) },
}));
jest.mock('@/services/storage/paradaDraftStorage', () => ({ clearParadaDraft: jest.fn() }));
jest.mock('@/domain/agility/service/serviceService', () => ({ serviceService: { clearDraft: jest.fn() } }));

const mockRegisterAsync = jest.fn();
jest.mock('@/domain/agility/service/useCase', () => ({
    useFindOneService: () => ({ service: { id: 'svc-1', serviceType: 'DELIVERY', routingId: 'rota-1' }, isLoading: false }),
    useFindServicesByRoutingId: () => ({ services: [] }),
    useGetServiceDraft: () => ({ draft: null }),
    useRegisterOccurrence: () => {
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
jest.mock('../../_hooks/useInsucessoDraft', () => ({
    useInsucessoDraft: () => ({
        selectedReason: null,
        setSelectedReason: jest.fn(),
        notes: 'Portão fechado',
        setNotes: jest.fn(),
        photos: [
            { uri: 'file://subiu.jpg', __s3Url: 'services/k0.jpg', __uploadStatus: 'uploaded' },
            { uri: 'file://local.jpg', __localUri: 'file://local.jpg', __uploadStatus: 'offline' },
        ],
        addPhotos: jest.fn(),
        removePhoto: jest.fn(),
        retryPhotoUpload: jest.fn(),
        clearDraft: mockClearDraft,
        getUploadedPhotoUrls: () => ['services/k0.jpg'],
    }),
}));

jest.mock('@/services/offline/useQueueRouteAction', () => ({ useQueueRouteAction: () => jest.fn() }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const FalhaScreen = require('../index').default;

const ERRO_DE_REDE = { success: false, error: { message: 'Sem conexão', code: 'AU-000' } };
const ESPELHO = [{ id: 'm9', name: 'Endereço não encontrado', code: 'ADDR', context: 'LAST_MILE' }];

let queryClient: QueryClient;

beforeEach(() => {
    mockButtons = {};
    queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
    mockFindAllActive.mockRejectedValue(ERRO_DE_REDE);
    mockLoadMirror.mockResolvedValue(ESPELHO);
});

afterEach(() => {
    onlineManager.setOnline(true);
    queryClient.clear();
    jest.clearAllMocks();
});

async function render() {
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(
            <QueryClientProvider client={queryClient}>
                <FalhaScreen />
            </QueryClientProvider>,
        );
    });
    for (let i = 0; i < 5; i++) {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }
    return tree;
}

it('offline e sem cache: os motivos do espelho aparecem', async () => {
    onlineManager.setOnline(false);
    const tree = await render();

    expect(mockLoadMirror).toHaveBeenCalledWith('LAST_MILE');
    expect(JSON.stringify(tree.toJSON())).toContain('Endereço não encontrado');
    expect(JSON.stringify(tree.toJSON())).not.toContain('Não foi possível carregar os motivos');
    act(() => tree.unmount());
});

it('offline com a lista no cache (pré-carga da rota): mostra a do cache', async () => {
    onlineManager.setOnline(false);
    queryClient.setQueryData(['order-occurrence-reasons', 'LAST_MILE'], [{ id: 'm1', name: 'Cliente ausente' }]);
    const tree = await render();

    expect(JSON.stringify(tree.toJSON())).toContain('Cliente ausente');
    act(() => tree.unmount());
});
