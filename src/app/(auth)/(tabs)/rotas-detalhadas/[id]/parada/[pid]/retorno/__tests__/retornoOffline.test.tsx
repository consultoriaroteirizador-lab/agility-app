/**
 * O retorno ao CD na fila: sem rede, com ação da rota ainda esperando envio, ou quando a chamada cai por rede, a
 * conclusão do retorno vai para a fila (`SERVICE_COMPLETION`) e o fechamento da rota logo atrás
 * (`ROUTING_COMPLETE`). O motorista nunca fica preso esperando a fila. Online e com a fila vazia, segue igual.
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
        LocalIcon: () => null,
        ScreenBase: casca,
        ServiceFlowTheme: casca,
        Text: casca,
        TouchableOpacityBox: casca,
    };
});
jest.mock('@/components/Button/ButtonBack', () => ({ ButtonBack: () => null }));
jest.mock('@/components/Icon/Icon', () => ({ Icon: () => null }));
let mockOnPhotosChange: ((fotos: { uri: string }[]) => void) | undefined;
jest.mock('@/components/MultiPhotoPicker', () => ({
    MultiPhotoPicker: (props: { onPhotosChange: (fotos: { uri: string }[]) => void }) => {
        mockOnPhotosChange = props.onPhotosChange;
        return null;
    },
}));
jest.mock('@/theme', () => ({ measure: { m20: 20 } }));
jest.mock('expo-image-picker', () => ({ MediaTypeOptions: { Images: 'Images' } }));
const mockRouter = { back: jest.fn(), replace: jest.fn() };
jest.mock('expo-router', () => ({
    useLocalSearchParams: () => ({ id: 'rota-1', pid: 'retorno-1' }),
    useRouter: () => mockRouter,
}));
const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));
jest.mock('@/services/location/getCurrentCoords', () => ({ getCurrentCoords: jest.fn().mockResolvedValue(null) }));
jest.mock('@/domain/ors/useRouteDirections', () => ({ useRouteDirections: () => null }));
jest.mock('@/domain/agility/distribution-center/useCase', () => ({
    useFindAllDistributionCenters: () => ({ distributionCenters: [] }),
}));
const mockUpload = jest.fn();
jest.mock('@/domain/agility/service/serviceUploadUtils', () => ({
    uploadMultipleServicePhotos: (...a: unknown[]) => mockUpload(...a),
}));

const mockCompleteRouting = jest.fn();
let mockRoutingOptions: { onError?: (e: unknown) => void } = {};
jest.mock('@/domain/agility/routing/useCase', () => ({
    useCompleteRouting: (opts: typeof mockRoutingOptions) => {
        mockRoutingOptions = opts ?? {};
        return { completeRouting: mockCompleteRouting, isLoading: false };
    },
    useFindOneRouting: () => ({ routing: { id: 'rota-1' } }),
    useGetRoutingMapData: () => ({ mapData: null, services: [] }),
    usePendingReturns: () => ({ pendentes: [] }),
    useReturnManifest: () => ({ items: [], isLoading: false }),
}));

const mockCompleteAsync = jest.fn();
let mockCompleteOptions: { onError?: (e: unknown) => void } = {};
jest.mock('@/domain/agility/service/useCase', () => ({
    useFindOneService: () => ({ service: { id: 'retorno-1', serviceType: 'RETURN', status: 'IN_ATTENDANCE' }, isLoading: false }),
    useCompleteServiceWithDetails: (opts: typeof mockCompleteOptions) => {
        mockCompleteOptions = opts ?? {};
        return { completeServiceWithDetailsAsync: mockCompleteAsync, isLoading: false };
    },
}));
jest.mock('../../../../../../_rotas/hooks', () => ({ useIsFieldServiceRoute: () => false }));
jest.mock('../../_components/shared/geo', () => ({ splitRouteAtLastStop: () => null }));
jest.mock('../../_components/shared/Map', () => ({ Map: () => null }));
jest.mock('../../_hooks', () => ({
    useStopActions: () => ({ handleStartAttendance: jest.fn(), isStartingAttendance: false }),
    useUserLocation: () => ({ userLocation: null }),
}));

const mockVaiParaAFila = jest.fn((_routingId?: string | null) => false);
jest.mock('@/services/offline/runOrQueue', () => ({
    ...jest.requireActual('@/services/offline/runOrQueue'),
    vaiParaAFila: (id?: string | null) => mockVaiParaAFila(id),
}));
const mockQueue = jest.fn(async (_input: Record<string, unknown>) => undefined);
jest.mock('@/services/offline/useQueueRouteAction', () => ({
    useQueueRouteAction: () => (input: Record<string, unknown>) => mockQueue(input),
}));

const ERRO_DE_REDE = { success: false, error: { code: 'AU-000', message: 'Sem conexão' } };

// eslint-disable-next-line @typescript-eslint/no-require-imports
const RetornoScreen = require('../index').default;

const BOTAO = 'Concluir retorno e finalizar rota';
let queryClient: QueryClient;

async function concluir(fotos: { uri: string }[] = []) {
    await act(async () => {
        TestRenderer.create(
            <QueryClientProvider client={queryClient}>
                <RetornoScreen />
            </QueryClientProvider>,
        );
    });
    if (fotos.length > 0) await act(async () => mockOnPhotosChange?.(fotos));
    await act(async () => {
        await mockButtons[BOTAO].onPress?.();
    });
}

beforeEach(() => {
    mockButtons = {};
    queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
});
afterEach(() => {
    onlineManager.setOnline(true);
    queryClient.clear();
    jest.clearAllMocks();
    mockVaiParaAFila.mockReturnValue(false);
    mockQueue.mockResolvedValue(undefined);
});

/** As ações que foram para a fila, só tipo e parada, na ordem. */
const naFila = () => mockQueue.mock.calls.map(([i]) => ({ kind: i.kind, serviceId: i.serviceId }));

it('sem rede: o retorno e o fechamento da rota vão para a fila, sem chamar a API', async () => {
    mockVaiParaAFila.mockReturnValue(true);

    await concluir([{ uri: 'file:///cache/carga.jpg' }]);

    expect(naFila()).toEqual([
        { kind: 'SERVICE_COMPLETION', serviceId: 'retorno-1' },
        { kind: 'ROUTING_COMPLETE', serviceId: undefined },
    ]);
    const retorno = mockQueue.mock.calls[0][0];
    expect(retorno).toMatchObject({
        routingId: 'rota-1',
        payload: { returnChecklist: [] },
        localFiles: [{ field: 'photoProof', uris: ['file:///cache/carga.jpg'] }],
    });
    // A mesma hora do toque nas duas ações.
    expect(retorno.occurredAt).toEqual(expect.any(String));
    expect(mockQueue.mock.calls[1][0].occurredAt).toBe(retorno.occurredAt);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockCompleteAsync).not.toHaveBeenCalled();
    expect(mockCompleteRouting).not.toHaveBeenCalled();
    expect(mockRouter.replace).toHaveBeenCalledWith('/(auth)/(tabs)');
    expect(mockShowToast).not.toHaveBeenCalled();
});

it('online: conclui o retorno e finaliza a rota, como hoje', async () => {
    mockCompleteAsync.mockResolvedValue({});

    await concluir();

    expect(mockCompleteAsync).toHaveBeenCalledWith(expect.objectContaining({ id: 'retorno-1' }));
    expect(mockCompleteRouting).toHaveBeenCalledWith('rota-1');
    expect(mockShowToast).not.toHaveBeenCalled();
});

it('online, a conclusão falha: o aviso sai uma vez só', async () => {
    const erro = { success: false, error: { message: 'Falhou' }, response: { status: 500 } };
    // Como o useMutationService: chama o onError da tela e rejeita o mutateAsync.
    mockCompleteAsync.mockImplementation(async () => {
        mockCompleteOptions.onError?.(erro);
        throw erro;
    });

    await concluir();

    expect(mockShowToast).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledWith({ message: 'Não foi possível concluir o retorno. Tente novamente.', type: 'error' });
});

it('online com ação da rota ainda na fila: entra na fila atrás dela, sem travar o motorista', async () => {
    mockVaiParaAFila.mockReturnValue(true);

    await concluir();

    expect(naFila()).toEqual([
        { kind: 'SERVICE_COMPLETION', serviceId: 'retorno-1' },
        { kind: 'ROUTING_COMPLETE', serviceId: undefined },
    ]);
    expect(mockCompleteAsync).not.toHaveBeenCalled();
    expect(mockShowToast).not.toHaveBeenCalled();
    expect(mockRouter.replace).toHaveBeenCalledWith('/(auth)/(tabs)');
});

it('online, a conclusão cai por rede: o retorno vai para a fila com as fotos do aparelho', async () => {
    mockUpload.mockRejectedValue(ERRO_DE_REDE);

    await concluir([{ uri: 'file:///cache/carga.jpg' }]);

    expect(naFila()).toEqual([
        { kind: 'SERVICE_COMPLETION', serviceId: 'retorno-1' },
        { kind: 'ROUTING_COMPLETE', serviceId: undefined },
    ]);
    expect(mockQueue.mock.calls[0][0]).toMatchObject({ localFiles: [{ field: 'photoProof', uris: ['file:///cache/carga.jpg'] }] });
    expect(mockCompleteAsync).not.toHaveBeenCalled();
    expect(mockShowToast).not.toHaveBeenCalled();
});

it('online, o retorno conclui e o fechamento da rota cai por rede: só o fechamento vai para a fila', async () => {
    mockCompleteAsync.mockResolvedValue({});

    await concluir();
    await act(async () => {
        mockRoutingOptions.onError?.(ERRO_DE_REDE);
    });

    expect(mockCompleteAsync).toHaveBeenCalledTimes(1);
    expect(naFila()).toEqual([{ kind: 'ROUTING_COMPLETE', serviceId: undefined }]);
    expect(mockRouter.replace).toHaveBeenCalledWith('/(auth)/(tabs)');
    expect(mockShowToast).not.toHaveBeenCalled();
});

it('não consegue guardar na fila: avisa e não sai da tela', async () => {
    mockVaiParaAFila.mockReturnValue(true);
    mockQueue.mockRejectedValue(new Error('disco cheio'));

    await concluir();

    expect(mockShowToast).toHaveBeenCalledWith({ message: 'Não foi possível concluir o retorno. Tente novamente.', type: 'error' });
    expect(mockRouter.replace).not.toHaveBeenCalled();
});
