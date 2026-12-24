/**
 * Caracterização do ParadaContext (leva 4 da auditoria): fixa o comportamento de hoje dos assuntos que os testes de
 * cache e de sem-rede não cobrem — rascunho (hidratação e auto-save), evidência (recebedor, checklist, fotos e
 * assinatura), etapas, TRANSFER, reset e o reset da cobrança por troca de parada. Escrito ANTES de quebrar o
 * provider em hooks: se um destes muda, a quebra mudou comportamento.
 */
import React from 'react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { ParadaProvider, useParada } from '../ParadaContext';

const mockUploadSignature = jest.fn();
const mockClearRemoteDraft = jest.fn();
const mockSaveBackendDraft = jest.fn();
const mockLoadDraft = jest.fn();
const mockSaveLocalDraft = jest.fn();
const mockClearLocalDraft = jest.fn();

jest.mock('@/domain/agility/service/serviceService', () => ({
    serviceService: {
        getLines: jest.fn().mockResolvedValue({ success: true, result: [] }),
        clearDraft: (...a: unknown[]) => mockClearRemoteDraft(...a),
    },
}));
jest.mock('@/domain/agility/form-group/formGroupService', () => ({
    formGroupService: { findOne: jest.fn().mockResolvedValue({ result: null }) },
}));
jest.mock('@/domain/agility/service/serviceUploadUtils', () => ({
    uploadMultipleServicePhotos: jest.fn().mockResolvedValue(['services/s1/foto.jpg']),
    uploadBase64Signature: (...a: unknown[]) => mockUploadSignature(...a),
}));

let mockService: Record<string, unknown> = {};
let mockBackendDraft: { draft: unknown; draftUpdatedAt: string | null; isFetched: boolean } = { draft: null, draftUpdatedAt: null, isFetched: true };
jest.mock('@/domain/agility/service/useCase', () => ({
    useFindOneService: () => ({ service: mockService, isLoading: false, isError: false, isRefetching: false }),
    useFindServicesByRoutingId: () => ({ services: [] }),
    useCheckLine: () => ({ checkLineAsync: jest.fn() }),
    useGetServiceDraft: () => mockBackendDraft,
    useSaveServiceDraft: () => ({ saveDraft: (...a: unknown[]) => mockSaveBackendDraft(...a) }),
}));
jest.mock('@/domain/agility/address/useCase', () => ({ useFindOneAddress: () => ({ address: null }) }));
jest.mock('@/domain/agility/driver/useCase', () => ({ useGetMe: () => ({ me: undefined }) }));
jest.mock('@/domain/agility/form-group-answer/useCase/useCreateFormGroupAnswer', () => ({
    useCreateFormGroupAnswer: () => ({ createFormGroupAnswer: jest.fn() }),
}));
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: jest.fn() }) }));
jest.mock('@/services/storage/paradaDraftStorage', () => ({
    clearParadaDraft: (...a: unknown[]) => mockClearLocalDraft(...a),
    loadParadaDraft: (...a: unknown[]) => mockLoadDraft(...a),
    saveParadaDraft: (...a: unknown[]) => mockSaveLocalDraft(...a),
}));
jest.mock('@/components', () => ({ ServiceFlowTheme: ({ children }: { children: unknown }) => children }));
jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'uuid-1' }));
jest.mock('@/services/offline/routeActions', () => ({ enqueueRouteAction: jest.fn() }));
jest.mock('@/services/outbox/useOutboxSync', () => ({ useOutboxOwner: () => 'tenant-1:driver-1' }));

const ENTREGA = {
    id: 's1',
    serviceType: 'DELIVERY',
    status: 'IN_ATTENDANCE',
    fantasyName: 'Mercado Bom Preço',
    formGroupIds: [] as string[],
    updatedAt: '2026-12-16T10:00:00.000Z',
};
const TRANSFER = {
    id: 's1',
    serviceType: 'TRANSFER',
    status: 'IN_PROGRESS',
    pickupAddress: { id: 'a-origem', formattedAddress: 'Origem A' },
    deliveryAddress: { id: 'a-destino', formattedAddress: 'Destino B' },
    updatedAt: '2026-12-16T10:00:00.000Z',
};

// As chaves do `value` (ParadaContextValue) de hoje: a quebra em hooks não pode tirar nem pôr nenhuma.
const CHAVES_DO_CONTEXTO = [
    'addFoto', 'arrived', 'bypassReasonCode', 'bypassReasonText', 'canStartService', 'checkCompleted', 'checkLine',
    'checklist', 'commitPickupLeg', 'completeCheck', 'completeReturnCheck', 'completionRequirements', 'delivered',
    'deliveryCode', 'effectiveAddress', 'etapa', 'fetchFormGroups', 'fetchLines', 'finalizing', 'formAnswersMap',
    'formCompleted', 'formGroups', 'formLoading', 'goToNextStep', 'goToPreviousStep', 'hasFormGroups', 'hasReturn',
    'isLoading', 'isParadaAtendida', 'isServiceStarted', 'isTransfer', 'linesState', 'observation', 'paymentAmount',
    'paymentMethod', 'pedidosDaParada', 'photos', 'pickupBypassReasonCode', 'pickupBypassReasonText', 'pickupCode',
    'pickupDone', 'pickupEvidence', 'recipient', 'recipientRelations', 'removeFoto', 'resetRecipient', 'resetState',
    'returnCheckCompleted', 'rotaId', 'service', 'serviceError', 'serviceId', 'setArrived', 'setBypassReasonCode',
    'setBypassReasonText', 'setDelivered', 'setDeliveryCode', 'setEtapa', 'setFinalizing', 'setFormAnswer',
    'setObservation', 'setPaymentAmount', 'setPaymentMethod', 'setPhotos', 'setPickupBypassReasonCode',
    'setPickupBypassReasonText', 'setPickupCode', 'setShowNavigation', 'setShowPaymentModal', 'setShowSignature',
    'setShowSuccess', 'setSignature', 'setTransferLeg', 'setUploadProgress', 'showNavigation', 'showPaymentModal',
    'showSignature', 'showSuccess', 'signature', 'startBlockReason', 'submitFormAnswers', 'transferLeg',
    'updateChecklist', 'updateRecipient', 'uploadProgress',
];

let ctx: ReturnType<typeof useParada>;
function Probe() {
    ctx = useParada();
    return null;
}

const esperar = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

describe('ParadaContext: caracterização antes da quebra em hooks', () => {
    let client: QueryClient;
    let tree: TestRenderer.ReactTestRenderer | undefined;

    const arvore = (serviceId: string) => (
        <QueryClientProvider client={client}>
            <ParadaProvider serviceId={serviceId} rotaId="r1">
                <Probe />
            </ParadaProvider>
        </QueryClientProvider>
    );

    const montar = async (serviceId = 's1') => {
        await act(async () => {
            tree = TestRenderer.create(arvore(serviceId));
        });
        await act(async () => {});
        await act(async () => {});
    };

    beforeEach(() => {
        jest.clearAllMocks();
        mockService = { ...ENTREGA };
        mockLoadDraft.mockResolvedValue(null);
        mockBackendDraft = { draft: null, draftUpdatedAt: null, isFetched: true };
        mockClearRemoteDraft.mockResolvedValue(undefined);
        client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
    });
    afterEach(() => {
        if (tree) act(() => tree!.unmount());
        tree = undefined;
        client.clear();
    });

    describe('etapas', () => {
        it('serviço em atendimento avança sozinho da etapa 1 para a 2', async () => {
            await montar();
            expect(ctx.etapa).toBe(2);
            expect(ctx.arrived).toBe(true);
            expect(ctx.isServiceStarted).toBe(true);
        });

        it('TRANSFER não avança sozinho, e o endereço segue a perna', async () => {
            mockService = { ...TRANSFER };
            await montar();
            expect(ctx.etapa).toBe(1);
            expect(ctx.isTransfer).toBe(true);
            expect(ctx.effectiveAddress?.formattedAddress).toBe('Origem A');
            act(() => ctx.setTransferLeg('delivery'));
            expect(ctx.effectiveAddress?.formattedAddress).toBe('Destino B');
        });

        it('próxima/anterior ficam entre 1 e 5', async () => {
            await montar();
            act(() => ctx.setEtapa(5));
            act(() => ctx.goToNextStep());
            expect(ctx.etapa).toBe(5);
            act(() => ctx.setEtapa(1));
            act(() => ctx.goToPreviousStep());
            expect(ctx.etapa).toBe(1);
        });
    });

    describe('evidência', () => {
        it('recebedor "cliente" preenche o nome com o do cliente; trocar de tipo apaga o nome', async () => {
            await montar();
            act(() => ctx.updateRecipient({ tipo: 'cliente' }));
            expect(ctx.recipient.nome).toBe('Mercado Bom Preço');
            act(() => ctx.updateRecipient({ tipo: 'porteiro' }));
            expect(ctx.recipient.nome).toBe('');
        });

        it('o checklist acompanha documento, foto e assinatura', async () => {
            await montar();
            expect(ctx.checklist).toEqual({ documento: false, foto: false, signature: false });
            act(() => ctx.updateRecipient({ nome: 'Ana', tipoDocumento: 'RG', numeroDocumento: '123' }));
            act(() => ctx.addFoto({ uri: 'https://cdn/foto.jpg', width: 1, height: 1 } as never));
            act(() => ctx.setSignature('https://cdn/assinatura.png'));
            expect(ctx.checklist).toEqual({ documento: true, foto: true, signature: true });
            act(() => ctx.removeFoto(0));
            expect(ctx.checklist.foto).toBe(false);
        });

        it('assinatura em base64 sobe sozinha e vira a URL devolvida', async () => {
            mockUploadSignature.mockResolvedValue('https://cdn/assinatura-enviada.png');
            await montar();
            await act(async () => ctx.setSignature('data:image/png;base64,AAA'));
            await act(async () => {});
            expect(mockUploadSignature).toHaveBeenCalledWith('data:image/png;base64,AAA', 's1');
            expect(ctx.signature).toBe('https://cdn/assinatura-enviada.png');
        });
    });

    describe('rascunho', () => {
        it('hidrata do aparelho: recebedor (sem o autofill apagar o nome), etapa, entregue, cobrança, fotos e respostas', async () => {
            mockLoadDraft.mockResolvedValue({
                localUpdatedAt: Date.now(),
                recipient: { tipo: 'porteiro', nome: 'João', tipoDocumento: 'CPF', numeroDocumento: '999' },
                observation: 'deixar na portaria',
                photoUrls: ['services/s1/a.jpg'],
                photoUrlsSigned: ['https://assinada/a.jpg'],
                signatureUrl: 'https://cdn/assinatura.png',
                paymentAmountCents: 1234,
                paymentMethod: 'PIX',
                etapa: 4,
                formAnswers: { q1: 'sim' },
            });
            await montar();
            expect(ctx.recipient).toMatchObject({ tipo: 'porteiro', nome: 'João', tipoDocumento: 'CPF', numeroDocumento: '999' });
            expect(ctx.observation).toBe('deixar na portaria');
            expect(ctx.etapa).toBe(4);
            expect(ctx.delivered).toBe(true);
            expect(ctx.paymentAmount).toBe('R$ 12,34');
            expect(ctx.paymentMethod).toBe('PIX');
            expect(ctx.signature).toBe('https://cdn/assinatura.png');
            expect(ctx.formAnswersMap).toEqual({ q1: 'sim' });
            expect(ctx.photos).toHaveLength(1);
            expect(ctx.photos[0]).toMatchObject({ uri: 'https://assinada/a.jpg', __s3Url: 'services/s1/a.jpg', __uploadStatus: 'uploaded' });
        });

        it('retomada depois da confirmação: formulário já respondido no servidor não volta', async () => {
            mockService = { ...ENTREGA, formGroupIds: ['fg1'], formGroupAnswers: [{ entityId: 's1', formGroupId: 'fg1' }] };
            mockLoadDraft.mockResolvedValue({ localUpdatedAt: Date.now(), etapa: 3 });
            await montar();
            expect(ctx.delivered).toBe(true);
            expect(ctx.formCompleted).toBe(true);
        });

        it('auto-save: grava no aparelho na hora e no servidor depois de 800 ms; finalizando, não grava', async () => {
            await montar();
            act(() => ctx.setObservation('portão azul'));
            expect(mockSaveLocalDraft).toHaveBeenLastCalledWith(
                's1',
                expect.objectContaining({ observation: 'portão azul', etapa: 2, localUpdatedAt: expect.any(Number) }),
            );
            expect(mockSaveBackendDraft).not.toHaveBeenCalled();
            await esperar(900);
            expect(mockSaveBackendDraft).toHaveBeenCalledTimes(1);
            expect(mockSaveBackendDraft.mock.calls[0][0]).toMatchObject({
                id: 's1',
                draft: { observation: 'portão azul', etapa: 2, clientDraftUpdatedAt: expect.any(String) },
            });

            mockSaveLocalDraft.mockClear();
            act(() => ctx.setFinalizing(true));
            act(() => ctx.setObservation('outra'));
            expect(mockSaveLocalDraft).not.toHaveBeenCalled();
        });

        // O `tipoDocumento: 'RG'` do recebedor inicial é valor padrão, não conteúdo: sem nada preenchido, o auto-save
        // não grava no aparelho nem chama o servidor. Até a leva 4 gravava, porque o RG contava em `draftHasAnyValue`.
        it('sem nada preenchido, não grava: o RG padrão do recebedor não é conteúdo', async () => {
            await montar();
            act(() => ctx.updateRecipient({ tipoDocumento: 'RG' }));
            await esperar(900);
            expect(mockSaveLocalDraft).not.toHaveBeenCalled();
            expect(mockSaveBackendDraft).not.toHaveBeenCalled();
        });

        it('tipoDocumento trocado pelo motorista é conteúdo e grava', async () => {
            await montar();
            act(() => ctx.updateRecipient({ tipoDocumento: 'CPF' }));
            expect(mockSaveLocalDraft).toHaveBeenLastCalledWith(
                's1',
                expect.objectContaining({ recipient: expect.objectContaining({ tipoDocumento: 'CPF' }) }),
            );
        });

        // A retomada pós-confirmação (`deliveredFromDraftEtapa`) depende do rascunho com etapa ≥ 3: recarregar o app
        // no check depois de "Entreguei" volta ao check, mesmo antes de o motorista preencher qualquer coisa.
        // Teste no navegador (23/12/2026): reabrir a parada regravava no servidor o rascunho que acabara de vir dele.
        it('rascunho restaurado do servidor não é regravado; a primeira edição grava', async () => {
            mockBackendDraft = {
                draft: { recipient: { nome: 'Maria', tipoDocumento: 'RG' }, observation: 'portão azul', etapa: 2 },
                draftUpdatedAt: new Date().toISOString(),
                isFetched: true,
            };
            await montar();
            expect(ctx.observation).toBe('portão azul');
            await esperar(900);
            expect(mockSaveLocalDraft).not.toHaveBeenCalled();
            expect(mockSaveBackendDraft).not.toHaveBeenCalled();

            act(() => ctx.setObservation('portão verde'));
            await esperar(900);
            expect(mockSaveBackendDraft).toHaveBeenCalledTimes(1);
            expect(mockSaveBackendDraft.mock.calls[0][0].draft).toMatchObject({ observation: 'portão verde' });
        });

        it('rascunho do aparelho mais novo que o do servidor sobe uma vez depois de restaurado', async () => {
            mockLoadDraft.mockResolvedValue({ localUpdatedAt: Date.now(), observation: 'sem sinal', etapa: 2 });
            await montar();
            await esperar(900);
            expect(mockSaveBackendDraft).toHaveBeenCalledTimes(1);
            expect(mockSaveBackendDraft.mock.calls[0][0].draft).toMatchObject({ observation: 'sem sinal' });
        });

        it('etapa ≥ 3 (motorista já confirmou) grava mesmo sem nada preenchido', async () => {
            await montar();
            act(() => ctx.setEtapa(3));
            expect(mockSaveLocalDraft).toHaveBeenLastCalledWith(
                's1',
                expect.objectContaining({ etapa: 3, recipient: expect.objectContaining({ tipoDocumento: 'RG' }) }),
            );
        });
    });

    describe('TRANSFER', () => {
        it('concluir a coleta guarda a evidência da origem e limpa a da entrega', async () => {
            mockService = { ...TRANSFER };
            await montar();
            act(() => {
                ctx.updateRecipient({ nome: 'Carlos', tipoDocumento: 'CPF', numeroDocumento: '111', relationCode: 'X', relationLabel: 'Xis' });
                ctx.addFoto({ uri: 'https://cdn/coleta.jpg', width: 1, height: 1 } as never);
                ctx.addFoto({ uri: 'file:///local.jpg', width: 1, height: 1, __uploadStatus: 'offline', __localUri: 'file:///local.jpg' } as never);
                ctx.setSignature('https://cdn/sig.png');
                ctx.setObservation('ok na origem');
                ctx.setDelivered(true);
                ctx.completeCheck();
                ctx.setEtapa(3);
            });
            act(() => ctx.commitPickupLeg());
            expect(ctx.pickupEvidence).toEqual({
                receivedBy: 'Carlos',
                receivedByDocumentType: 'CPF',
                receivedByDocument: '111',
                receivedByRelationCode: 'X',
                receivedByRelationLabel: 'Xis',
                signatureUrl: 'https://cdn/sig.png',
                photoUrls: ['https://cdn/coleta.jpg'],
                localPhotoUris: ['file:///local.jpg'],
                notes: 'ok na origem',
            });
            expect(ctx.recipient).toEqual({ tipo: null, nome: '', tipoDocumento: 'RG', numeroDocumento: '' });
            expect(ctx.photos).toEqual([]);
            expect(ctx.signature).toBeNull();
            expect(ctx.observation).toBe('');
            expect(ctx.checkCompleted).toBe(false);
            expect(ctx.delivered).toBe(false);
            expect(ctx.pickupDone).toBe(true);
            expect(ctx.transferLeg).toBe('delivery');
            expect(ctx.etapa).toBe(1);
        });
    });

    describe('reset', () => {
        it('resetState volta tudo ao início e apaga o rascunho do aparelho e do servidor', async () => {
            await montar();
            act(() => {
                ctx.updateRecipient({ nome: 'Ana' });
                ctx.setObservation('x');
                ctx.setDelivered(true);
                ctx.setShowSuccess(true);
                ctx.setFinalizing(true);
                ctx.completeCheck();
                ctx.completeReturnCheck();
                ctx.setPaymentAmount('R$ 1,00');
                ctx.setDeliveryCode('123');
                ctx.setPickupCode('456');
                ctx.setFormAnswer('q1', 'sim');
            });
            mockClearLocalDraft.mockClear();
            act(() => ctx.resetState());
            expect(ctx.etapa).toBe(1);
            expect(ctx.delivered).toBe(false);
            expect(ctx.recipient.nome).toBe('');
            expect(ctx.observation).toBe('');
            expect(ctx.showSuccess).toBe(false);
            expect(ctx.finalizing).toBe(false);
            expect(ctx.checkCompleted).toBe(false);
            expect(ctx.returnCheckCompleted).toBe(false);
            expect(ctx.paymentAmount).toBe('');
            expect(ctx.deliveryCode).toBe('');
            expect(ctx.pickupCode).toBe('');
            expect(ctx.formAnswersMap).toEqual({});
            expect(ctx.transferLeg).toBe('pickup');
            expect(mockClearLocalDraft).toHaveBeenCalledWith('s1');
            expect(mockClearRemoteDraft).toHaveBeenCalledWith('s1');
        });

        it('trocar de parada zera cobrança e códigos', async () => {
            await montar('s1');
            act(() => {
                ctx.setShowPaymentModal(true);
                ctx.setPaymentAmount('R$ 5,00');
                ctx.setPaymentMethod('PIX' as never);
                ctx.setDeliveryCode('1');
                ctx.setBypassReasonCode('MOTIVO');
                ctx.setBypassReasonText('texto');
                ctx.setPickupCode('2');
                ctx.setPickupBypassReasonCode('M2');
                ctx.setPickupBypassReasonText('t2');
            });
            await act(async () => {
                tree!.update(arvore('s2'));
            });
            expect(ctx.showPaymentModal).toBe(false);
            expect(ctx.paymentAmount).toBe('');
            expect(ctx.paymentMethod).toBeNull();
            expect(ctx.deliveryCode).toBe('');
            expect(ctx.bypassReasonCode).toBeNull();
            expect(ctx.bypassReasonText).toBe('');
            expect(ctx.pickupCode).toBe('');
            expect(ctx.pickupBypassReasonCode).toBeNull();
            expect(ctx.pickupBypassReasonText).toBe('');
        });
    });

    it('o valor do contexto expõe exatamente as 85 chaves de hoje', async () => {
        await montar();
        expect(Object.keys(ctx).sort()).toEqual([...CHAVES_DO_CONTEXTO].sort());
    });
});
