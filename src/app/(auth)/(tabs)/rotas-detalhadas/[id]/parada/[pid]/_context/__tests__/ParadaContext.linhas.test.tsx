/**
 * Busca das linhas ao trocar de parada no MESMO provider. As telas (entrega, coleta, service, transfer) chamam
 * `fetchLines` num efeito do filho, e efeitos de filhos rodam antes dos do pai: o reset de `linesFetchedRef` por
 * serviceId (no provider) roda depois da busca que o filho acabou de marcar. Conta as chamadas da API de linhas
 * num serviço sem linhas (lista vazia), o caso em que só a marca impede a busca de se repetir.
 */
import React, { useEffect } from 'react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { ParadaProvider, useParada } from '../ParadaContext';

const mockGetLines = jest.fn();

jest.mock('@/domain/agility/service/serviceService', () => ({
    serviceService: {
        getLines: (...a: unknown[]) => mockGetLines(...a),
        clearDraft: jest.fn().mockResolvedValue(undefined),
    },
}));
jest.mock('@/domain/agility/form-group/formGroupService', () => ({
    formGroupService: { findOne: jest.fn().mockResolvedValue({ result: null }) },
}));
jest.mock('@/domain/agility/service/serviceUploadUtils', () => ({
    uploadMultipleServicePhotos: jest.fn().mockResolvedValue([]),
    uploadBase64Signature: jest.fn(),
}));
jest.mock('@/domain/agility/service/useCase', () => ({
    useFindOneService: (id: string) => ({
        service: { id, serviceType: 'DELIVERY', status: 'IN_ATTENDANCE', formGroupIds: [], updatedAt: '2026-12-16T10:00:00.000Z' },
        isLoading: false,
        isError: false,
        isRefetching: false,
    }),
    useFindServicesByRoutingId: () => ({ services: [] }),
    useCheckLine: () => ({ checkLineAsync: jest.fn() }),
    useGetServiceDraft: () => ({ draft: null, draftUpdatedAt: null, isFetched: true }),
    useSaveServiceDraft: () => ({ saveDraft: jest.fn() }),
}));
jest.mock('@/domain/agility/address/useCase', () => ({ useFindOneAddress: () => ({ address: null }) }));
jest.mock('@/domain/agility/driver/useCase', () => ({ useGetMe: () => ({ me: undefined }) }));
jest.mock('@/domain/agility/form-group-answer/useCase/useCreateFormGroupAnswer', () => ({
    useCreateFormGroupAnswer: () => ({ createFormGroupAnswer: jest.fn() }),
}));
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: jest.fn() }) }));
jest.mock('@/services/storage/paradaDraftStorage', () => ({
    clearParadaDraft: jest.fn().mockResolvedValue(undefined),
    loadParadaDraft: jest.fn().mockResolvedValue(null),
    saveParadaDraft: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/components', () => ({ ServiceFlowTheme: ({ children }: { children: unknown }) => children }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'uuid-1' }));
jest.mock('@/services/offline/routeActions', () => ({ enqueueRouteAction: jest.fn() }));
jest.mock('@/services/outbox/useOutboxSync', () => ({ useOutboxOwner: () => 'tenant-1:driver-1' }));

// O mesmo efeito das telas (ex.: `entrega/index.tsx`): busca as linhas enquanto a lista estiver vazia.
function TelaQueBuscaLinhas() {
    const { isLoading, linesState, fetchLines } = useParada();
    useEffect(() => {
        if (!isLoading && linesState.lines.length === 0 && !linesState.loading) {
            fetchLines();
        }
    }, [isLoading, linesState.lines.length, linesState.loading, fetchLines]);
    return null;
}

const chamadasPara = (serviceId: string) => mockGetLines.mock.calls.filter(([sid]) => sid === serviceId).length;

describe('ParadaContext: busca das linhas por serviceId', () => {
    let client: QueryClient;
    let tree: TestRenderer.ReactTestRenderer | undefined;

    const arvore = (serviceId: string) => (
        <QueryClientProvider client={client}>
            <ParadaProvider serviceId={serviceId} rotaId="r1">
                <TelaQueBuscaLinhas />
            </ParadaProvider>
        </QueryClientProvider>
    );
    const assentar = async () => {
        for (let i = 0; i < 5; i++) await act(async () => {});
    };

    beforeEach(() => {
        jest.clearAllMocks();
        mockGetLines.mockResolvedValue({ success: true, result: [] });
        client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
    });
    afterEach(() => {
        if (tree) act(() => tree!.unmount());
        tree = undefined;
        client.clear();
    });

    it('na montagem, busca as linhas uma vez só', async () => {
        await act(async () => {
            tree = TestRenderer.create(arvore('s1'));
        });
        await assentar();
        expect(chamadasPara('s1')).toBe(1);
    });

    it('ao trocar de serviceId, busca as linhas do novo uma vez só', async () => {
        await act(async () => {
            tree = TestRenderer.create(arvore('s1'));
        });
        await assentar();
        await act(async () => {
            tree!.update(arvore('s2'));
        });
        await assentar();
        expect(chamadasPara('s2')).toBe(1);
    });
});
