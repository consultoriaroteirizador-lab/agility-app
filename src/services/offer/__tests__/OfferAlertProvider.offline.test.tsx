/** Task 11: aceitar a oferta precisa do servidor na hora. Sem rede avisa e não chama a API; a oferta fica no popup. */
import React from 'react';

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { OfferAlertProvider } from '../OfferAlertProvider';

// Sem JSX nas fábricas: o React Compiler injetaria o cache `_c`, que o jest.mock recusa.
let mockButtons: Record<string, { onPress?: () => unknown }> = {};
jest.mock('@/components', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    const casca = (props: { children?: unknown }) => createElement(View, null, props.children);
    const button = (props: { title: string; onPress?: () => unknown }) => {
        mockButtons[props.title] = props;
        return null;
    };
    return { Box: casca, Button: button, Text: casca, TextButton: button };
});
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/hooks', () => ({ useAppSafeArea: () => ({ bottom: 0, top: 0 }) }));
const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));
jest.mock('@/services/authCredentials/useAuthCredentialsService', () => ({
    useAuthCredentialsService: () => ({ userAuth: { driverId: 'd1' } }),
}));
jest.mock('@/domain/agility/driver/useCase', () => ({ useFindOneDriver: () => ({ driver: { isAvailable: true } }) }));
jest.mock('@/app/(auth)/(tabs)/rotas-detalhadas/[id]/parada/[pid]/_hooks/useUserLocation', () => ({
    useUserLocation: () => ({ userLocation: null }),
}));
const mockAcceptAsync = jest.fn();
const mockRoutings = [{ id: 'o1', code: 'R-1', offerExpiresAt: null, totalServices: 3, totalValue: 100 }];
jest.mock('@/domain/agility/routing/useCase', () => ({
    payloadDeAceite: () => ({}),
    useAcceptRouting: () => ({ acceptRoutingAsync: mockAcceptAsync, isLoading: false }),
    useFindBroadcastingRoutings: () => ({ routings: mockRoutings, dataUpdatedAt: 1 }),
}));

afterEach(() => {
    onlineManager.setOnline(true);
    jest.clearAllMocks();
});

it('offline: "Aceitar" avisa "Disponível só com internet." e não chama a API', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    mockButtons = {};
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(
            <QueryClientProvider client={client}>
                <OfferAlertProvider>{null}</OfferAlertProvider>
            </QueryClientProvider>,
        );
    });
    expect(mockButtons.Aceitar).toBeDefined();
    onlineManager.setOnline(false);

    await act(async () => {
        await mockButtons.Aceitar.onPress?.();
    });

    expect(mockAcceptAsync).not.toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith({ message: 'Disponível só com internet.', type: 'error' });
    act(() => tree.unmount());
    client.clear();
});
