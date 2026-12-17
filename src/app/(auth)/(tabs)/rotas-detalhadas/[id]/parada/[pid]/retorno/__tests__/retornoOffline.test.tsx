/**
 * Task 11: o retorno ao CD ainda não tem tipo na fila offline. Sem rede, "Concluir retorno" avisa
 * "Disponível só com internet." e não chama a API; online segue igual, com um aviso só quando falha.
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
jest.mock('@/components/MultiPhotoPicker', () => ({ MultiPhotoPicker: () => null }));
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
jest.mock('@/domain/agility/routing/useCase', () => ({
    useCompleteRouting: () => ({ completeRouting: mockCompleteRouting, isLoading: false }),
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
const mockEsperarFila = jest.fn(async (_routingId: string) => true);
jest.mock('@/services/offline/runOrQueue', () => ({
    ...jest.requireActual('@/services/offline/runOrQueue'),
    vaiParaAFila: (id?: string | null) => mockVaiParaAFila(id),
    esperarFilaDaRota: (id: string) => mockEsperarFila(id),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const RetornoScreen = require('../index').default;

const BOTAO = 'Concluir retorno e finalizar rota';
let queryClient: QueryClient;

async function concluir() {
    await act(async () => {
        TestRenderer.create(
            <QueryClientProvider client={queryClient}>
                <RetornoScreen />
            </QueryClientProvider>,
        );
    });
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
    mockEsperarFila.mockResolvedValue(true);
});

it('sem rede: avisa "Disponível só com internet." e não chama a API', async () => {
    onlineManager.setOnline(false);

    await concluir();

    expect(mockShowToast).toHaveBeenCalledWith({ message: 'Disponível só com internet.', type: 'error' });
    expect(mockCompleteAsync).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockCompleteRouting).not.toHaveBeenCalled();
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

it('online com ação da rota ainda na fila: espera a fila sair e só então conclui', async () => {
    mockVaiParaAFila.mockReturnValue(true);
    mockEsperarFila.mockResolvedValue(true);
    mockCompleteAsync.mockResolvedValue({});

    await concluir();

    expect(mockEsperarFila).toHaveBeenCalledWith('rota-1');
    expect(mockCompleteAsync).toHaveBeenCalledWith(expect.objectContaining({ id: 'retorno-1' }));
    expect(mockCompleteRouting).toHaveBeenCalledWith('rota-1');
});

it('online com a fila da rota ainda pendente depois da espera: avisa e não passa na frente', async () => {
    mockVaiParaAFila.mockReturnValue(true);
    mockEsperarFila.mockResolvedValue(false);

    await concluir();

    expect(mockShowToast).toHaveBeenCalledWith({
        message: 'Ainda enviando o que você fez antes nesta rota. Tente de novo em instantes.',
        type: 'error',
    });
    expect(mockUpload).not.toHaveBeenCalled();
    expect(mockCompleteAsync).not.toHaveBeenCalled();
    expect(mockCompleteRouting).not.toHaveBeenCalled();
});
