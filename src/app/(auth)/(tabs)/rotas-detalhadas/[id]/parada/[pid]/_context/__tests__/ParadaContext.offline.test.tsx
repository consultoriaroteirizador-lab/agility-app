/**
 * Task 11: sem rede a conferência de linha (LINE_CHECK) e o formulário da parada (FORM_ANSWER) vão para a fila, e a
 * foto tirada sem rede fica no aparelho sem marca de erro (`offline`).
 */
import React, { useEffect } from 'react';

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { ParadaProvider, useParada } from '../ParadaContext';

const mockGetLines = jest.fn();
const mockFindOne = jest.fn();
const mockCheckLineAsync = jest.fn();
const mockCreateAnswer = jest.fn();
const mockUpload = jest.fn();

jest.mock('@/domain/agility/service/serviceService', () => ({
    serviceService: { getLines: (...a: unknown[]) => mockGetLines(...a) },
}));
jest.mock('@/domain/agility/form-group/formGroupService', () => ({
    formGroupService: { findOne: (...a: unknown[]) => mockFindOne(...a) },
}));
jest.mock('@/domain/agility/service/serviceUploadUtils', () => ({
    uploadMultipleServicePhotos: (...a: unknown[]) => mockUpload(...a),
    uploadBase64Signature: jest.fn(),
}));

const mockService = { id: 's1', serviceType: 'DELIVERY', status: 'IN_ATTENDANCE', formGroupIds: ['fg1'], updatedAt: '2026-12-16T10:00:00.000Z' };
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
    useCreateFormGroupAnswer: () => ({ createFormGroupAnswer: (...a: unknown[]) => mockCreateAnswer(...a) }),
}));
const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));
jest.mock('@/services/storage/paradaDraftStorage', () => ({
    clearParadaDraft: jest.fn(),
    loadParadaDraft: jest.fn().mockResolvedValue(null),
    saveParadaDraft: jest.fn(),
}));
jest.mock('@/components', () => ({ ServiceFlowTheme: ({ children }: { children: unknown }) => children }));
jest.mock('expo-image-picker', () => ({}));

// O uuid do expo-crypto vem vazio do mock nativo do jest-expo.
let mockUuidSeq = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `uuid-${++mockUuidSeq}` }));
const mockEnqueue = jest.fn();
jest.mock('@/services/offline/routeActions', () => ({ enqueueRouteAction: (...a: unknown[]) => mockEnqueue(...a) }));
jest.mock('@/services/outbox/useOutboxSync', () => ({ useOutboxOwner: () => 'tenant-1:driver-1' }));
// Ação anterior desta rota ainda na fila (o resto do módulo é o real).
let mockFilaDaRota = false;
jest.mock('@/services/offline/runOrQueue', () => {
    const real = jest.requireActual('@/services/offline/runOrQueue');
    return { ...real, vaiParaAFila: (id?: string | null) => mockFilaDaRota || real.vaiParaAFila(id) };
});

const semRede = { error: { code: 'AU-000' } };
const linha = { id: 'l1', name: 'Caixa', quantity: 1, direction: 'DELIVERY', status: 'PENDING' };
const grupo = {
    id: 'fg1',
    name: 'Checklist',
    forms: [{ id: 'f1', formGroupId: 'fg1', title: 'A', questions: [{ id: 'q1', formId: 'f1', text: 'Tudo ok?', responseType: 'TEXT', options: null }] }],
};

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

describe('ParadaContext sem rede (Task 11)', () => {
    let client: QueryClient;
    let tree: TestRenderer.ReactTestRenderer | undefined;
    beforeEach(() => {
        jest.clearAllMocks();
        client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false, staleTime: 1000 * 60 * 5 } } });
        client.setQueryData(['services', 's1'], { result: mockService });
        client.setQueryData(['serviceLines', 's1', 'items'], { success: true, result: [linha] });
        client.setQueryData(['form-groups', 'fg1'], { success: true, result: grupo });
        mockGetLines.mockRejectedValue(semRede);
        mockFindOne.mockRejectedValue(semRede);
        mockEnqueue.mockResolvedValue(undefined);
    });
    afterEach(() => {
        onlineManager.setOnline(true);
        mockFilaDaRota = false;
        if (tree) act(() => tree!.unmount());
        tree = undefined;
        client.clear();
    });

    const montar = async () => {
        await act(async () => {
            tree = TestRenderer.create(
                <QueryClientProvider client={client}>
                    <ParadaProvider serviceId="s1" rotaId="r1">
                        <Probe />
                    </ParadaProvider>
                </QueryClientProvider>,
            );
        });
        await act(async () => {});
    };

    it('offline, conferir a linha: enfileira LINE_CHECK (foto do aparelho em localFiles) e o cache fica conferido', async () => {
        await montar();
        onlineManager.setOnline(false);

        await act(async () => {
            await ctx.checkLine('l1', { status: 'DAMAGED', notes: 'Amassada', photoProof: 'file:///fotos/dano.jpg' });
        });
        await act(async () => {});

        expect(mockCheckLineAsync).not.toHaveBeenCalled();
        expect(mockEnqueue).toHaveBeenCalledWith(
            client,
            {
                kind: 'LINE_CHECK',
                routingId: 'r1',
                serviceId: 's1',
                baseUpdatedAt: '2026-12-16T10:00:00.000Z',
                payload: { status: 'DAMAGED', notes: 'Amassada', lineId: 'l1', family: 'items' },
                localFiles: [{ field: 'photoProof', uris: ['file:///fotos/dano.jpg'] }],
                occurredAt: expect.any(String),
            },
            'tenant-1:driver-1',
        );
        const emCache = client.getQueryData<{ result: { id: string; status: string }[] }>(['serviceLines', 's1', 'items']);
        expect(emCache?.result[0].status).toBe('DAMAGED');
        expect(ctx.linesState.lines[0].status).toBe('DAMAGED');
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('online, mas o check cai por rede: enfileira com a chave da foto no corpo e não desfaz a marcação', async () => {
        mockCheckLineAsync.mockRejectedValue(semRede);
        await montar();

        await act(async () => {
            await ctx.checkLine('l1', { status: 'CHECKED', photoProof: 'services/s1/foto.jpg' });
        });
        await act(async () => {});

        expect(mockCheckLineAsync).toHaveBeenCalledTimes(1);
        expect(mockEnqueue).toHaveBeenCalledWith(
            client,
            expect.objectContaining({ kind: 'LINE_CHECK', payload: { status: 'CHECKED', photoProof: 'services/s1/foto.jpg', lineId: 'l1', family: 'items' } }),
            'tenant-1:driver-1',
        );
        expect(ctx.linesState.lines[0].status).toBe('CHECKED');
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('offline, enviar o formulário: enfileira FORM_ANSWER (entityType SERVICE) e marca o formulário como feito', async () => {
        await montar();
        onlineManager.setOnline(false);

        act(() => {
            ctx.setFormAnswer('q1', 'Sim');
        });
        await act(async () => {
            await ctx.submitFormAnswers();
        });

        expect(mockCreateAnswer).not.toHaveBeenCalled();
        expect(mockEnqueue).toHaveBeenCalledWith(
            client,
            {
                id: expect.any(String),
                kind: 'FORM_ANSWER',
                routingId: 'r1',
                serviceId: 's1',
                baseUpdatedAt: '2026-12-16T10:00:00.000Z',
                payload: {
                    formGroupId: 'fg1',
                    respondedAt: expect.any(String),
                    entityType: 'SERVICE',
                    entityId: 's1',
                    formAnswers: [{ formId: 'f1', answers: [{ questionId: 'q1', value: 'Sim' }] }],
                },
                occurredAt: expect.any(String),
            },
            'tenant-1:driver-1',
        );
        expect(ctx.formCompleted).toBe(true);
    });

    it('online, o formulário cai por rede: o POST leva clientActionId e o item da fila usa o MESMO id', async () => {
        await montar();
        mockCreateAnswer.mockRejectedValue(semRede);

        act(() => {
            ctx.setFormAnswer('q1', 'Sim');
        });
        await act(async () => {
            await ctx.submitFormAnswers();
        });

        expect(mockCreateAnswer).toHaveBeenCalledTimes(1);
        const enviado = mockCreateAnswer.mock.calls[0][0];
        expect(typeof enviado.clientActionId).toBe('string');
        expect(enviado).toMatchObject({ formGroupId: 'fg1', entityType: 'SERVICE', entityId: 's1' });
        const [, item] = mockEnqueue.mock.calls[0];
        expect(item.id).toBe(enviado.clientActionId);
        // O corpo da fila é o do driver-sync: lá o id vai no próprio item, não no payload.
        expect(item.payload).not.toHaveProperty('clientActionId');
        expect(ctx.formCompleted).toBe(true);
    });

    it('offline, foto nova: não tenta subir e fica "offline" (sem marca de erro)', async () => {
        await montar();
        onlineManager.setOnline(false);

        await act(async () => {
            ctx.setPhotos([{ uri: 'file:///fotos/a.jpg', width: 1, height: 1 }]);
        });
        await act(async () => {});

        expect(mockUpload).not.toHaveBeenCalled();
        expect((ctx.photos[0] as { __uploadStatus?: string }).__uploadStatus).toBe('offline');
    });

    it('a rede cai no meio do upload: a foto fica "offline", não "failed"', async () => {
        mockUpload.mockRejectedValue(semRede);
        await montar();

        await act(async () => {
            ctx.setPhotos([{ uri: 'file:///fotos/b.jpg', width: 1, height: 1 }]);
        });
        await act(async () => {});

        expect(mockUpload).toHaveBeenCalledTimes(1);
        expect((ctx.photos[0] as { __uploadStatus?: string }).__uploadStatus).toBe('offline');
    });

    it('online com ação da rota ainda na fila: a foto nova não sobe agora e fica no aparelho para a fila', async () => {
        await montar();
        mockFilaDaRota = true;

        await act(async () => {
            ctx.setPhotos([{ uri: 'file:///fotos/c.jpg', width: 1, height: 1 }]);
        });
        await act(async () => {});

        expect(mockUpload).not.toHaveBeenCalled();
        expect((ctx.photos[0] as { __uploadStatus?: string }).__uploadStatus).toBe('offline');
    });
});
