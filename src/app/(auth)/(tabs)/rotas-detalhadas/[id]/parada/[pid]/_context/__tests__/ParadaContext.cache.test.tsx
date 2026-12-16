/**
 * Offline (Parte 2, Task 8): as linhas e os formulários da parada passam pelo cache do React Query.
 * Com o cache preenchido e a API devolvendo o erro "sem rede" do app (`AU-000`), o contexto mostra o
 * que está no cache em vez de ficar vazio.
 */
import React, { useEffect } from 'react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { ParadaProvider, useParada } from '../ParadaContext';

const mockGetLines = jest.fn();
const mockFindOne = jest.fn();
const mockCheckLineAsync = jest.fn();

jest.mock('@/domain/agility/service/serviceService', () => ({
    serviceService: { getLines: (...a: unknown[]) => mockGetLines(...a) },
}));
jest.mock('@/domain/agility/form-group/formGroupService', () => ({
    formGroupService: { findOne: (...a: unknown[]) => mockFindOne(...a) },
}));

const mockService = { id: 's1', serviceType: 'DELIVERY', status: 'PENDING', formGroupIds: ['fg1'] };
jest.mock('@/domain/agility/service/useCase', () => ({
    useFindOneService: () => ({ service: mockService, isLoading: false, isError: false, isRefetching: false }),
    useFindServicesByRoutingId: () => ({ services: [] }),
    useCheckLine: () => ({ checkLineAsync: (...a: unknown[]) => mockCheckLineAsync(...a) }),
    useGetServiceDraft: () => ({ draft: null, draftUpdatedAt: null, isFetched: true }),
    useSaveServiceDraft: () => ({ saveDraft: jest.fn() }),
}));
jest.mock('@/domain/agility/address/useCase', () => ({ useFindOneAddress: () => ({ address: null }) }));
jest.mock('@/domain/agility/driver/useCase', () => ({ useGetMe: () => ({ me: undefined }) }));
jest.mock('@/domain/agility/form-group-answer/useCase/useCreateFormGroupAnswer', () => ({
    useCreateFormGroupAnswer: () => ({ mutateAsync: jest.fn() }),
}));
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: jest.fn() }) }));
jest.mock('@/services/storage/paradaDraftStorage', () => ({
    clearParadaDraft: jest.fn(),
    loadParadaDraft: jest.fn().mockResolvedValue(null),
    saveParadaDraft: jest.fn(),
}));
jest.mock('@/components', () => ({ ServiceFlowTheme: ({ children }: { children: unknown }) => children }));
jest.mock('expo-image-picker', () => ({}));

const semRede = { error: { code: 'AU-000' } };
const linha = { id: 'l1', name: 'Caixa', quantity: 1, direction: 'DELIVERY' };
const grupo = { id: 'fg1', name: 'Checklist', questions: [] };

let ctx: ReturnType<typeof useParada>;
function Probe() {
    const c = useParada();
    ctx = c;
    useEffect(() => {
        c.fetchLines();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return null;
}

describe('ParadaContext: linhas e formulários pelo cache', () => {
    let client: QueryClient;
    beforeEach(() => {
        jest.clearAllMocks();
        client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false, staleTime: 1000 * 60 * 5 } } });
    });
    afterEach(() => client.clear());

    const montar = async () => {
        await act(async () => {
            TestRenderer.create(
                <QueryClientProvider client={client}>
                    <ParadaProvider serviceId="s1" rotaId="r1">
                        <Probe />
                    </ParadaProvider>
                </QueryClientProvider>,
            );
        });
        await act(async () => {});
    };

    it('online, o cache não vale: mostra o que a API devolve', async () => {
        client.setQueryData(['serviceLines', 's1', 'items'], { success: true, result: [linha] });
        mockGetLines.mockResolvedValue({ success: true, result: [{ ...linha, id: 'l2' }] });
        mockFindOne.mockResolvedValue({ success: true, result: grupo });

        await montar();

        expect(ctx.linesState.lines.map((l) => l.id)).toEqual(['l2']);
    });

    it('depois de um check com sucesso, a linha do cache fica conferida', async () => {
        client.setQueryData(['serviceLines', 's1', 'items'], { success: true, result: [{ ...linha, status: 'PENDING' }] });
        mockGetLines.mockRejectedValue(semRede);
        mockFindOne.mockRejectedValue(semRede);
        mockCheckLineAsync.mockResolvedValue({});

        await montar();
        await act(async () => {
            await ctx.checkLine('l1', { status: 'CHECKED' });
        });
        await act(async () => {});

        const emCache = client.getQueryData<{ result: { id: string; status: string }[] }>(['serviceLines', 's1', 'items']);
        expect(emCache?.result[0].status).toBe('CHECKED');
    });

    it('sem rede, mostra as linhas e os formulários que estão no cache', async () => {
        client.setQueryData(['serviceLines', 's1', 'items'], { success: true, result: [linha] });
        client.setQueryData(['form-groups', 'fg1'], { success: true, result: grupo });
        mockGetLines.mockRejectedValue(semRede);
        mockFindOne.mockRejectedValue(semRede);

        await act(async () => {
            TestRenderer.create(
                <QueryClientProvider client={client}>
                    <ParadaProvider serviceId="s1" rotaId="r1">
                        <Probe />
                    </ParadaProvider>
                </QueryClientProvider>,
            );
        });
        await act(async () => {});

        expect(ctx.linesState.lines.map((l) => l.id)).toEqual(['l1']);
        expect(ctx.formGroups.map((g) => g.id)).toEqual(['fg1']);
    });

    it('sem rede, as linhas e os formulários do cache continuam em sucesso (o persister só grava sucesso)', async () => {
        client.setQueryData(['serviceLines', 's1', 'items'], { success: true, result: [linha] });
        client.setQueryData(['form-groups', 'fg1'], { success: true, result: grupo });
        mockGetLines.mockRejectedValue(semRede);
        mockFindOne.mockRejectedValue(semRede);

        await montar();

        const cache = client.getQueryCache();
        expect(cache.find({ queryKey: ['serviceLines', 's1', 'items'] })?.state.status).toBe('success');
        expect(cache.find({ queryKey: ['form-groups', 'fg1'] })?.state.status).toBe('success');
    });
});
