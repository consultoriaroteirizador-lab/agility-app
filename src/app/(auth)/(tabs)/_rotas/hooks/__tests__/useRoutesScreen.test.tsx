/**
 * Pull-to-refresh sem rede: o refetch de uma query pausada só termina quando a rede volta, então o
 * spinner não pode esperar por ele.
 */
import React from 'react';

import { IsRestoringProvider, QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { useRoutesScreen } from '../useRoutesScreen';

const mockRefetch = jest.fn();
const mockPrefetchDoDia = jest.fn().mockResolvedValue(undefined);
let mockRoutings: { id: string }[] = [];
let mockUpdatedAt = 0;
jest.mock('expo-router', () => ({
    useRouter: () => ({ push: jest.fn() }),
    useFocusEffect: jest.fn(),
}));
jest.mock('@/domain/agility/driver/useCase', () => ({
    useFindOneDriver: () => ({ driver: { isAvailable: true } }),
    useUpdateDriver: () => ({ updateDriver: jest.fn(), isLoading: false }),
}));
jest.mock('@/domain/agility/routing/useCase', () => ({
    useFindMyActiveRoutings: () => ({ routings: mockRoutings, dataUpdatedAt: mockUpdatedAt, isLoading: false, isError: false, refetch: mockRefetch }),
}));
jest.mock('@/services', () => ({ useAuthCredentialsService: () => ({ userAuth: { driverId: 'd1' } }) }));
jest.mock('@/services/offline/prefetchRoutesOfTheDay', () => ({ prefetchRoutesOfTheDay: (...a: unknown[]) => mockPrefetchDoDia(...a) }));
jest.mock('@/services/outbox/useOutboxSync', () => ({ useOutboxOwner: () => 'dono' }));
jest.mock('@/services/location/trackingGate', () => ({ resolveDisplayedAvailability: (a: boolean) => a }));
jest.mock('../useRoutesModals', () => ({
    useRoutesModals: () => ({ unavailablePopup: false, openRoute: jest.fn(), closeUnavailablePopup: jest.fn() }),
}));

let hook!: ReturnType<typeof useRoutesScreen>;
function Probe() {
    hook = useRoutesScreen();
    return null;
}

function render() {
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <QueryClientProvider client={client}>
                <Probe />
            </QueryClientProvider>,
        );
    });
    return tree;
}

afterEach(() => {
    onlineManager.setOnline(true);
    mockRoutings = [];
    mockUpdatedAt = 0;
    mockPrefetchDoDia.mockClear();
});

it('sem rede o pull-to-refresh não fica preso esperando um refetch pausado', async () => {
    onlineManager.setOnline(false);
    mockRefetch.mockReset().mockReturnValue(new Promise(() => undefined)); // pausado: nunca resolve
    const tree = render();

    await act(async () => {
        await hook.onRefresh();
    });

    expect(hook.refreshing).toBe(false);
    act(() => tree.unmount());
});

it('com rede espera o refetch e então desliga o spinner', async () => {
    let resolver!: () => void;
    mockRefetch.mockReset().mockReturnValue(new Promise<void>(r => (resolver = r)));
    const tree = render();

    let pronto!: Promise<void>;
    await act(async () => {
        pronto = hook.onRefresh();
    });
    expect(hook.refreshing).toBe(true);
    await act(async () => {
        resolver();
        await pronto;
    });
    expect(hook.refreshing).toBe(false);
    act(() => tree.unmount());
});

it('enquanto o cache do disco é restaurado a lista conta como carregando (não mostra "sem rotas")', () => {
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <QueryClientProvider client={client}>
                <IsRestoringProvider value={true}>
                    <Probe />
                </IsRestoringProvider>
            </QueryClientProvider>,
        );
    });
    expect(hook.isLoading).toBe(true);
    act(() => tree.unmount());
});

it('cada busca da lista que dá certo guarda as rotas do dia no aparelho, sem abrir cada rota', () => {
    mockRoutings = [{ id: 'r1' }];
    mockUpdatedAt = 1000;
    const tree = render();
    expect(mockPrefetchDoDia).toHaveBeenCalledTimes(1);
    expect(mockPrefetchDoDia.mock.calls[0][1]).toEqual([{ id: 'r1' }]);
    expect(mockPrefetchDoDia.mock.calls[0][2]).toEqual({ owner: 'dono' });
    act(() => tree.unmount());
});

it('antes da primeira busca da lista dar certo, não baixa nada', () => {
    const tree = render();
    expect(mockPrefetchDoDia).not.toHaveBeenCalled();
    act(() => tree.unmount());
});
