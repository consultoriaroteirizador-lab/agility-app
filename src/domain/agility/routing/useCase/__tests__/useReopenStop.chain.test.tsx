/**
 * Reabrir a parada pela cadeia real (useMutationService + QueryClient de verdade), só o HTTP mockado: a tela da
 * parada lê `['services', serviceId]` e precisa sair de "Parada não realizada" assim que o servidor confirma.
 */
import React from 'react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { useFindOneService } from '@/domain/agility/service/useCase/useFindOneService';

import { useReopenStop } from '../useReopenStop';

jest.mock('@/services/modalError/useModalErrorService', () => ({ useModalErrorService: () => ({ openModal: jest.fn() }) }));
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: jest.fn() }) }));
const mockReopen = jest.fn();
jest.mock('../../routingService', () => ({ routingService: { reopenStop: (...a: unknown[]) => mockReopen(...a) } }));
const mockFindOne = jest.fn();
jest.mock('@/domain/agility/service/serviceService', () => ({ serviceService: { findOne: (...a: unknown[]) => mockFindOne(...a) } }));

const FALHOU = { success: true, result: { id: 's-1', status: 'FAILED', isFailed: true, isAssigned: false, address: { street: 'Rua A' } } };
const tick = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

describe('useReopenStop + tela da parada', () => {
    let client: QueryClient;
    let tree: TestRenderer.ReactTestRenderer;
    let estado: Record<string, unknown> | null;
    let reabrir: ReturnType<typeof useReopenStop>['reopenStop'];
    const onSuccess = jest.fn();

    async function montar() {
        function Probe() {
            estado = useFindOneService('s-1').service as unknown as Record<string, unknown> | null;
            reabrir = useReopenStop({ onSuccess }).reopenStop;
            return null;
        }
        await act(async () => {
            tree = TestRenderer.create(<QueryClientProvider client={client}><Probe /></QueryClientProvider>);
        });
        await tick();
        expect(estado).toMatchObject({ status: 'FAILED', isFailed: true });
    }

    beforeEach(() => {
        client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        mockReopen.mockResolvedValue({ success: true, message: 'Parada reaberta no fim da rota', result: { routingId: 'rota-1', serviceId: 's-1' } });
    });
    afterEach(() => {
        act(() => tree.unmount());
        client.clear();
        jest.clearAllMocks();
    });

    it('confirmada a reabertura, a parada sai de FAILED na hora, sem esperar o GET da parada (dev lento)', async () => {
        mockFindOne.mockResolvedValueOnce(FALHOU);
        mockFindOne.mockReturnValue(new Promise(() => undefined)); // o refetch não volta
        await montar();

        await act(async () => {
            reabrir({ routingId: 'rota-1', serviceId: 's-1' });
        });
        await tick();

        expect(onSuccess).toHaveBeenCalled();
        // Pendente de novo; o resto do dado da parada fica como estava até o servidor responder.
        expect(estado).toMatchObject({ status: 'ASSIGNED', isFailed: false, isAssigned: true, address: { street: 'Rua A' } });
    });

    it('quando o GET volta, vale o dado do servidor', async () => {
        mockFindOne.mockResolvedValueOnce(FALHOU);
        mockFindOne.mockResolvedValue({ success: true, result: { id: 's-1', status: 'ASSIGNED', isFailed: false, sequenceOrder: 9 } });
        await montar();

        await act(async () => {
            reabrir({ routingId: 'rota-1', serviceId: 's-1' });
        });
        await tick();

        expect(estado).toMatchObject({ status: 'ASSIGNED', sequenceOrder: 9 });
    });
});
