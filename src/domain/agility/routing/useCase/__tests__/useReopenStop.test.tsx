/**
 * Reabrir a parada com insucesso (F6, item 22) move a parada para o fim da rota e muda o status dela: a lista da rota,
 * o mapa e a lista de "não entregues" precisam refazer, como em qualquer mudança de parada.
 */
import React from 'react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { KEY_ROUTINGS, KEY_SERVICES } from '@/domain/queryKeys';

import { useReopenStop } from '../useReopenStop';

let mockConfig: { action?: (v: unknown) => unknown; onSuccess?: (data: unknown) => unknown } = {};
jest.mock('@/api', () => ({
    useMutationService: (config: typeof mockConfig) => {
        mockConfig = config;
        return { mutate: jest.fn(), isLoading: false, isSuccess: false, isError: false };
    },
}));
const mockReopenStop = jest.fn();
jest.mock('../../routingService', () => ({ routingService: { reopenStop: (...a: unknown[]) => mockReopenStop(...a) } }));

it('chama a rota da reabertura e, no sucesso, invalida as chaves da parada e da rota', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
    queryClient.setQueryData([KEY_SERVICES, 'routing', 'rota-1'], { result: [] });
    queryClient.setQueryData([KEY_ROUTINGS, 'non-delivered', 'rota-1'], { result: [] });
    const onSuccess = jest.fn();
    // O back devolve a rota e a parada: é delas que saem as chaves.
    const resposta = { success: true, result: { routingId: 'rota-1', serviceId: 's-1' } };

    function Probe() {
        useReopenStop({ onSuccess });
        return null;
    }
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <QueryClientProvider client={queryClient}>
                <Probe />
            </QueryClientProvider>,
        );
    });

    mockConfig.action?.({ routingId: 'rota-1', serviceId: 's-1' });
    expect(mockReopenStop).toHaveBeenCalledWith('rota-1', 's-1');

    await act(async () => {
        await mockConfig.onSuccess?.(resposta);
    });

    expect(queryClient.getQueryState([KEY_SERVICES, 'routing', 'rota-1'])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState([KEY_ROUTINGS, 'non-delivered', 'rota-1'])?.isInvalidated).toBe(true);
    expect(onSuccess).toHaveBeenCalledWith(resposta);

    act(() => tree.unmount());
    queryClient.clear();
});
