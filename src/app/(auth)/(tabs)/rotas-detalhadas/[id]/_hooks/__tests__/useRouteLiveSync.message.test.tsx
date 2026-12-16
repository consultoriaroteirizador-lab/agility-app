/** Task 12: `service_updated` com `message` (revisão da central) vira aviso ao motorista; sem `message`, só atualiza. */
import React from 'react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { useRouteLiveSync } from '../useRouteLiveSync';

let mockOpts: { onServiceUpdated?: (d: Record<string, unknown>) => void } = {};
jest.mock('@/domain/agility/tracking/useCase/useTrackingWebSocket', () => ({
    useTrackingWebSocket: (opts: typeof mockOpts) => {
        mockOpts = opts;
        return { connect: jest.fn(), disconnect: jest.fn() };
    },
}));
const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));

describe('useRouteLiveSync message', () => {
    let client: QueryClient;
    beforeEach(() => {
        mockShowToast.mockClear();
        client = new QueryClient();
        function Probe() {
            useRouteLiveSync('r1');
            return null;
        }
        act(() => {
            TestRenderer.create(
                <QueryClientProvider client={client}>
                    <Probe />
                </QueryClientProvider>,
            );
        });
    });

    it('com message: mostra o aviso e atualiza', () => {
        const spy = jest.spyOn(client, 'invalidateQueries');
        act(() => mockOpts.onServiceUpdated?.({ id: 's1', routingId: 'r1', message: 'A central revisou a parada P-1: mantida.' }));
        expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ message: 'A central revisou a parada P-1: mantida.' }));
        expect(spy).toHaveBeenCalled();
    });

    it('sem message: só atualiza', () => {
        const spy = jest.spyOn(client, 'invalidateQueries');
        act(() => mockOpts.onServiceUpdated?.({ id: 's1', routingId: 'r1' }));
        expect(mockShowToast).not.toHaveBeenCalled();
        expect(spy).toHaveBeenCalled();
    });

    it('message de outra rota não aparece', () => {
        act(() => mockOpts.onServiceUpdated?.({ id: 's1', routingId: 'r2', message: 'x' }));
        expect(mockShowToast).not.toHaveBeenCalled();
    });
});
