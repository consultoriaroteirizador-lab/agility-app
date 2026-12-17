/**
 * `useServiceCompletion` virou o dono unico da pergunta "o motorista ja pode
 * concluir?" nas Tasks 8/9 do epico de finalizacao dinamica (junto com
 * `SharedEtapaDados` e `TransferEtapaFinalizarColeta`, que chamam o mesmo
 * `validateCompletion`). Nenhum teste cobria o hook isolado — so as telas por
 * cima. Este arquivo fecha essa lacuna com o padrao "Probe" de
 * `useStopStatus.test.tsx`: mocka `useParada` (usado tanto por este hook
 * quanto por `useServiceUpload`, que ele chama por baixo) e roda o hook fora
 * de uma tela de verdade.
 *
 * `useServiceCompletion` tambem chama `useCompleteServiceWithDetails` e
 * `useQueryClient` (react-query). `useQueryClient` exige um `QueryClient` no
 * contexto para nao lancar no render — por isso o `Probe` roda dentro de um
 * `QueryClientProvider`, mesmo sem nenhuma chamada de rede disparada por estes
 * testes (so lemos `canFinalize`/`missing`, nunca chamamos `handleFinalizar`).
 *
 * `useCompleteServiceWithDetails` e importado do barrel
 * `@/domain/agility/service/useCase`, que TAMBEM reexporta
 * `useFindServicesByRoutingId` — esse puxa, em cascata,
 * `occurrenceReasonsStorage` -> `storage.ts` -> `@react-native-async-storage/
 * async-storage`, cujo modulo nativo nao existe no ambiente jest deste projeto
 * (falha com "[@RNC/AsyncStorage]: NativeModule: AsyncStorage is null", sem
 * relacao nenhuma com o hook sob teste). A saida foi mockar o barrel inteiro,
 * devolvendo so o hook que `useServiceCompletion` de fato usa.
 */
import React from 'react';

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import type { CompletionRequirements, FlowCompletionRequirements } from '@/domain/agility/company/completionRequirements';
import { resolveCompletionRequirements } from '@/domain/agility/company/completionRequirements';
import { KEY_FINANCE, KEY_WALLET } from '@/domain/queryKeys';
import { settleRouteAction, trackPendingRouteAction } from '@/services/offline/localProjection';
import { subscribeOutboxDrainRequests } from '@/services/outbox/outboxEvents';

import { useParada } from '../../_context/ParadaContext';
import { useServiceCompletion } from '../useServiceCompletion';

jest.mock('../../_context/ParadaContext', () => ({
    useParada: jest.fn(),
}));

// Nomeado com prefixo "mock" (exigencia do jest para ser referenciado dentro do
// factory abaixo) — e o unico jeito de espionar o payload que `handleFinalizar`
// manda para a API sem bater em rede de verdade.
const mockCompleteServiceWithDetailsAsync = jest.fn();

// O hook de mutação é o REAL (com o `useMutationService` por baixo): a recusa do back passa
// pelo `onError` dele, e só assim dá para provar que a frase aparece numa superfície só
// (achado 4 da revisão final). A rede é o `serviceService`, que repassa ao mock no
// formato `{ id, details }` que os testes abaixo já conferem. Sem valor configurado, responde
// o envelope de sucesso (o `onSuccess` do `useMutationService` lê `data.message`).
jest.mock('@/domain/agility/service/serviceService', () => ({
    serviceService: {
        completeWithDetails: async (id: string, details: unknown) =>
            (await mockCompleteServiceWithDetailsAsync({ id, details })) ?? { success: true, result: {} },
    },
}));
jest.mock('@/domain/agility/service/useCase', () => ({
    useCompleteServiceWithDetails: jest.requireActual('@/domain/agility/service/useCase/useCompleteServiceWithDetails')
        .useCompleteServiceWithDetails,
}));

const mockOpenModal = jest.fn();
jest.mock('@/services/modalError/useModalErrorService', () => ({ useModalErrorService: () => ({ openModal: mockOpenModal }) }));

// `handleFinalizar` sobe fotos/assinatura e le GPS antes de montar o payload —
// nenhum dos tres precisa (nem pode, sem NativeModules) rodar de verdade aqui.
const mockUploadPhotos = jest.fn().mockResolvedValue([]);
const mockUploadSignature = jest.fn().mockResolvedValue(null);
const mockBase64ToTempFile = jest.fn();
const mockUploadPhotoUris = jest.fn();
jest.mock('@/domain/agility/service/serviceUploadUtils', () => ({
    uploadServicePhotoUris: (...a: unknown[]) => mockUploadPhotoUris(...a),
    uploadMultipleServicePhotos: (...a: unknown[]) => mockUploadPhotos(...a),
    uploadBase64Signature: (...a: unknown[]) => mockUploadSignature(...a),
    base64ToTempFile: (...a: unknown[]) => mockBase64ToTempFile(...a),
}));

const mockEnqueue = jest.fn();
jest.mock('@/services/offline/routeActions', () => ({ enqueueRouteAction: (...a: unknown[]) => mockEnqueue(...a) }));
jest.mock('@/services/outbox/useOutboxSync', () => ({ useOutboxOwner: () => 'tenant-1:driver-1' }));

jest.mock('@/services/location/getCurrentCoords', () => ({
    getCurrentCoords: jest.fn().mockResolvedValue(undefined),
}));

const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));

// `useParada` real devolve dezenas de campos; o mock so precisa dos que
// `useServiceCompletion` e `useServiceUpload` (chamado por baixo) leem.
// `as unknown as jest.Mock` porque o objeto mockado nao satisfaz o tipo
// completo de `ParadaContextValue` — e nao precisa, ambos os hooks so leem um
// subconjunto dele.
const mockedUseParada = useParada as unknown as jest.Mock;

// `resolveCompletionRequirements(undefined)` cai no default de cada campo
// (`resolveMode` sem match => 'REQUIRED', `resolvePhotos` sem `min` => 1) —
// exatamente o fixture "tudo exigido" que representa a empresa que nunca
// configurou nada.
const REQUIRED_FLOW: FlowCompletionRequirements = resolveCompletionRequirements(undefined).delivery;

const HIDDEN_FLOW: FlowCompletionRequirements = {
    recipientType: 'HIDDEN',
    recipientIdentity: 'HIDDEN',
    signature: 'HIDDEN',
    photos: { mode: 'HIDDEN', min: 1, stamp: false },
};

const ALL_REQUIRED: CompletionRequirements = {
    delivery: REQUIRED_FLOW,
    pickup: REQUIRED_FLOW,
    service: REQUIRED_FLOW,
};

const ALL_HIDDEN: CompletionRequirements = {
    delivery: HIDDEN_FLOW,
    pickup: HIDDEN_FLOW,
    service: HIDDEN_FLOW,
};

interface ParadaOverrides {
    recipient?: {
        tipo?: string | null;
        nome?: string;
        tipoDocumento?: string;
        numeroDocumento?: string;
        relationCode?: string;
        relationLabel?: string;
    } | null;
    signature?: string | null;
    photos?: unknown[];
    completionRequirements?: CompletionRequirements;
    pickupEvidence?: {
        receivedBy?: string;
        receivedByDocumentType?: string;
        receivedByDocument?: string;
        receivedByRelationCode?: string;
        receivedByRelationLabel?: string;
        signatureUrl?: string;
        photoUrls: string[];
        localPhotoUris?: string[];
        notes?: string;
    } | null;
    /** O pedido tem formulario proprio vinculado (`service.formGroupIds`). */
    hasFormGroups?: boolean;
    /** Pedido carregado no contexto (só os campos que o hook lê). */
    service?: Record<string, unknown> | null;
    paymentAmount?: string;
    paymentMethod?: string | null;
    deliveryCode?: string;
    bypassReasonCode?: string | null;
    observation?: string;
}

/** Contexto mínimo que `useServiceCompletion` + `useServiceUpload` precisam. */
function makeParadaContext(overrides: ParadaOverrides = {}) {
    return {
        service: overrides.service ?? null,
        serviceId: 'service-1',
        rotaId: 'rota-1',
        recipient: overrides.recipient ?? null,
        observation: overrides.observation ?? '',
        checklist: {},
        finalizing: false,
        setFinalizing: jest.fn(),
        setShowSuccess: jest.fn(),
        resetState: jest.fn(),
        photos: overrides.photos ?? [],
        paymentAmount: overrides.paymentAmount ?? '',
        paymentMethod: overrides.paymentMethod ?? null,
        pickupEvidence: overrides.pickupEvidence ?? null,
        deliveryCode: overrides.deliveryCode ?? '',
        bypassReasonCode: overrides.bypassReasonCode ?? null,
        bypassReasonText: '',
        completionRequirements: overrides.completionRequirements ?? ALL_REQUIRED,
        // Default false: pedido SEM formulario proprio, o caso comum. Os testes que
        // usam tudo-oculto e ainda assim esperam conclusao precisam ligar isto — e
        // exatamente essa a regra nova.
        hasFormGroups: overrides.hasFormGroups ?? false,
        signature: overrides.signature ?? null,
        setPhotos: jest.fn(),
        setSignature: jest.fn(),
        uploadProgress: new Map(),
        setUploadProgress: jest.fn(),
    };
}

/** Roda o hook fora de uma tela de verdade, capturando o resultado do render. */
function runHook(serviceType: Parameters<typeof useServiceCompletion>[0], queryClient = new QueryClient()) {
    let captured: ReturnType<typeof useServiceCompletion> | undefined;
    function Probe() {
        captured = useServiceCompletion(serviceType);
        return null;
    }
    act(() => {
        TestRenderer.create(
            <QueryClientProvider client={queryClient}>
                <Probe />
            </QueryClientProvider>,
        );
    });
    if (!captured) throw new Error('useServiceCompletion não retornou nada');
    return captured;
}

describe('useServiceCompletion — regra unica de conclusao', () => {
    afterEach(() => {
        mockedUseParada.mockReset();
        mockCompleteServiceWithDetailsAsync.mockReset();
        mockShowToast.mockReset();
        mockOpenModal.mockReset();
    });

    it('tudo REQUIRED e estado vazio: canFinalize falso e missing com os quatro rotulos', () => {
        mockedUseParada.mockReturnValue(makeParadaContext());

        // ALL_REQUIRED aplica o mesmo REQUIRED_FLOW aos tres buckets — o
        // serviceType aqui e so o do unico chamador real (SharedEtapaFinalizacao
        // sempre passa explicito, useServiceCompletion nao tem mais default).
        const result = runHook('entrega');

        expect(result.canFinalize).toBe(false);
        expect(result.missing).toEqual(['quem recebeu', 'nome e documento', 'assinatura', 'foto']);
    });

    it('tudo REQUIRED e estado completo: canFinalize verdadeiro', () => {
        mockedUseParada.mockReturnValue(
            makeParadaContext({
                recipient: { tipo: 'cliente', nome: 'Fulano', numeroDocumento: '12345678900' },
                signature: 'data:image/png;base64,abc',
                photos: [{ uri: 'file://a.jpg' }],
            }),
        );

        const result = runHook('entrega');

        expect(result.canFinalize).toBe(true);
        expect(result.missing).toEqual([]);
    });

    // Regra do dono (21/09/2026): nao da para finalizar um servico sem NENHUMA
    // evidencia. Tudo oculto so libera quando o pedido tem formulario proprio —
    // antes disso, esta combinacao concluia com absolutamente nada.
    it('tudo HIDDEN, sem formulario e estado vazio: BLOQUEIA com mensagem propria', () => {
        mockedUseParada.mockReturnValue(makeParadaContext({ completionRequirements: ALL_HIDDEN }));

        const result = runHook('servico');

        expect(result.canFinalize).toBe(false);
        // Nao ha campo a citar (a tela de dados nem existe): a mensagem vem inteira.
        expect(result.missing).toEqual([]);
        expect(result.blockMessage).toContain('formulário');
    });

    it('tudo HIDDEN COM formulario vinculado: canFinalize VERDADEIRO', () => {
        mockedUseParada.mockReturnValue(
            makeParadaContext({ completionRequirements: ALL_HIDDEN, hasFormGroups: true }),
        );

        const result = runHook('servico');

        expect(result.canFinalize).toBe(true);
        expect(result.missing).toEqual([]);
        expect(result.blockMessage).toBeUndefined();
    });

    it('signature HIDDEN com foto faltando: missing cita foto e NAO cita assinatura (prova que o rodape nao mente)', () => {
        const requirements: CompletionRequirements = {
            ...ALL_REQUIRED,
            delivery: { ...REQUIRED_FLOW, signature: 'HIDDEN' },
        };
        mockedUseParada.mockReturnValue(
            makeParadaContext({
                completionRequirements: requirements,
                recipient: { tipo: 'cliente', nome: 'Fulano', numeroDocumento: '12345678900' },
                // sem foto e sem assinatura — mas assinatura nao e mais exigida.
            }),
        );

        const result = runHook('entrega');

        expect(result.canFinalize).toBe(false);
        expect(result.missing).toContain('foto');
        expect(result.missing).not.toContain('assinatura');
    });

    it('photos REQUIRED min 2 com 1 foto: bloqueado citando 2 fotos', () => {
        const requirements: CompletionRequirements = {
            ...ALL_REQUIRED,
            delivery: { ...REQUIRED_FLOW, photos: { mode: 'REQUIRED', min: 2, stamp: false } },
        };
        mockedUseParada.mockReturnValue(
            makeParadaContext({
                completionRequirements: requirements,
                recipient: { tipo: 'cliente', nome: 'Fulano', numeroDocumento: '12345678900' },
                signature: 'data:image/png;base64,abc',
                photos: [{ uri: 'file://a.jpg' }],
            }),
        );

        const result = runHook('entrega');

        expect(result.canFinalize).toBe(false);
        expect(result.missing).toContain('2 fotos');
    });

    describe('mapeamento serviceType -> fluxo do contrato', () => {
        // delivery exige tudo, pickup esconde tudo, service exige 3 fotos —
        // requisitos DIFERENTES por fluxo para provar que cada `serviceType`
        // realmente le o bucket certo (e nao, por coincidencia, sempre o mesmo).
        const requirements: CompletionRequirements = {
            delivery: REQUIRED_FLOW,
            pickup: HIDDEN_FLOW,
            service: { ...REQUIRED_FLOW, photos: { mode: 'REQUIRED', min: 3, stamp: false } },
        };

        it("'entrega' le 'delivery' (tudo exigido, estado vazio bloqueia)", () => {
            mockedUseParada.mockReturnValue(makeParadaContext({ completionRequirements: requirements }));

            const result = runHook('entrega');

            expect(result.canFinalize).toBe(false);
            expect(result.missing).toEqual(['quem recebeu', 'nome e documento', 'assinatura', 'foto']);
        });

        // Com formulario vinculado para isolar o teste no MAPEAMENTO de bucket: sem
        // ele a trava de evidencia bloquearia por outro motivo (ver bloco acima) e o
        // teste passaria a verde sem provar que 'coleta' leu 'pickup'.
        it("'coleta' le 'pickup' (tudo oculto, libera mesmo com estado vazio)", () => {
            mockedUseParada.mockReturnValue(
                makeParadaContext({ completionRequirements: requirements, hasFormGroups: true }),
            );

            const result = runHook('coleta');

            expect(result.canFinalize).toBe(true);
            expect(result.missing).toEqual([]);
        });

        it("'servico' le 'service' (min de fotos proprio do fluxo, 2 nao bastam)", () => {
            mockedUseParada.mockReturnValue(
                makeParadaContext({
                    completionRequirements: requirements,
                    recipient: { tipo: 'cliente', nome: 'Fulano', numeroDocumento: '12345678900' },
                    signature: 'data:image/png;base64,abc',
                    photos: [{ uri: 'file://a.jpg' }, { uri: 'file://b.jpg' }],
                }),
            );

            const result = runHook('servico');

            expect(result.canFinalize).toBe(false);
            expect(result.missing).toEqual(['3 fotos']);
        });
    });

    describe('payload de conclusao — identificacao de quem recebeu (Task 8)', () => {
        // Gate de conclusao (canFinalize) ja e coberto pelos blocos acima — aqui
        // o requirements e ALL_HIDDEN de proposito, para isolar o teste no que
        // `handleFinalizar` monta no payload, sem a exigencia de campo interferir.
        // `hasFormGroups: true` pelo mesmo motivo: sem formulario, ALL_HIDDEN cai na
        // trava de evidencia e `handleFinalizar` sai antes de montar payload nenhum.
        it('envia documento e relacao de quem recebeu no payload de conclusao', async () => {
            mockedUseParada.mockReturnValue(
                makeParadaContext({
                    completionRequirements: ALL_HIDDEN,
                    hasFormGroups: true,
                    recipient: {
                        tipo: 'porteiro',
                        nome: 'Elaine Rocha',
                        tipoDocumento: 'RG',
                        numeroDocumento: '12.456.789-01',
                        relationCode: 'PORTEIRO',
                        relationLabel: 'Porteiro',
                    },
                    photos: [{ uri: 'a.jpg' }],
                    signature: 'sig.png',
                }),
            );

            const result = runHook('entrega');

            await act(async () => {
                await result.handleFinalizar();
            });

            expect(mockCompleteServiceWithDetailsAsync).toHaveBeenCalledWith(
                expect.objectContaining({
                    details: expect.objectContaining({
                        receivedBy: 'Elaine Rocha',
                        receivedByDocumentType: 'RG',
                        receivedByDocument: '12.456.789-01',
                        receivedByRelationCode: 'PORTEIRO',
                        receivedByRelationLabel: 'Porteiro',
                    }),
                }),
            );
        });

        // Par direto do teste abaixo — mesmo `recipient` (tipo/nome/tipoDocumento),
        // só o `numeroDocumento` muda (preenchido aqui, em branco lá). Sem este
        // par, "nao envia campo vazio" passaria mesmo com o bloco inteiro
        // removido, porque ausência de campo já é o comportamento de baseline.
        it('documento preenchido: receivedByDocument/Type vao no payload', async () => {
            mockedUseParada.mockReturnValue(
                makeParadaContext({
                    completionRequirements: ALL_HIDDEN,
                    hasFormGroups: true,
                    recipient: { tipo: 'cliente', nome: 'Ana', tipoDocumento: 'RG', numeroDocumento: '123.456.789-00' },
                    photos: [{ uri: 'a.jpg' }],
                    signature: 'sig.png',
                }),
            );

            const result = runHook('entrega');

            await act(async () => {
                await result.handleFinalizar();
            });

            const [payloadArg] = mockCompleteServiceWithDetailsAsync.mock.calls[0];
            expect(payloadArg.details).toEqual(
                expect.objectContaining({
                    receivedByDocumentType: 'RG',
                    receivedByDocument: '123.456.789-00',
                }),
            );
        });

        it('nao envia campo vazio — documento em branco nao vira string vazia no banco', async () => {
            mockedUseParada.mockReturnValue(
                makeParadaContext({
                    completionRequirements: ALL_HIDDEN,
                    hasFormGroups: true,
                    recipient: { tipo: 'cliente', nome: 'Ana', tipoDocumento: 'RG', numeroDocumento: '   ' },
                    photos: [{ uri: 'a.jpg' }],
                    signature: 'sig.png',
                }),
            );

            const result = runHook('entrega');

            await act(async () => {
                await result.handleFinalizar();
            });

            const [payloadArg] = mockCompleteServiceWithDetailsAsync.mock.calls[0];
            expect(payloadArg.details).not.toHaveProperty('receivedByDocument');
            expect(payloadArg.details).not.toHaveProperty('receivedByDocumentType');
        });

        // relationCode sem relationLabel e dado incompleto (JSON.stringify
        // derruba `undefined`, o backend recebe code sem rotulo — comprovante
        // em branco). `draftToRecipient` le JSON que outro cliente/versao pode
        // ter escrito assim; o gate tem que proteger os dois lados.
        it('relationCode sem relationLabel: nenhum dos dois vai no payload', async () => {
            mockedUseParada.mockReturnValue(
                makeParadaContext({
                    completionRequirements: ALL_HIDDEN,
                    hasFormGroups: true,
                    recipient: {
                        tipo: 'porteiro',
                        nome: 'Elaine Rocha',
                        relationCode: 'PORTEIRO',
                        // relationLabel ausente de proposito (draft antigo/outro cliente).
                    },
                    photos: [{ uri: 'a.jpg' }],
                    signature: 'sig.png',
                }),
            );

            const result = runHook('entrega');

            await act(async () => {
                await result.handleFinalizar();
            });

            const [payloadArg] = mockCompleteServiceWithDetailsAsync.mock.calls[0];
            expect(payloadArg.details).not.toHaveProperty('receivedByRelationCode');
            expect(payloadArg.details).not.toHaveProperty('receivedByRelationLabel');
        });

        // `pickupCompletion` (perna de coleta do TRANSFER) tinha os 4 campos
        // acrescentados em useServiceCompletion.ts sem nenhum teste cobrindo —
        // remover aquele bloco por engano nao quebrava nada. `pickupEvidence`
        // no harness era sempre `null`; agora e configuravel via override.
        it('TRANSFER: documento e relacao da perna de coleta vao dentro de pickupCompletion', async () => {
            mockedUseParada.mockReturnValue(
                makeParadaContext({
                    completionRequirements: ALL_HIDDEN,
                    hasFormGroups: true,
                    photos: [],
                    signature: null,
                    pickupEvidence: {
                        receivedBy: 'Joao Estoquista',
                        receivedByDocumentType: 'RG',
                        receivedByDocument: '98.765.432-00',
                        receivedByRelationCode: 'ESTOQUISTA',
                        receivedByRelationLabel: 'Estoquista',
                        photoUrls: [],
                    },
                }),
            );

            const result = runHook('entrega');

            await act(async () => {
                await result.handleFinalizar();
            });

            const [payloadArg] = mockCompleteServiceWithDetailsAsync.mock.calls[0];
            expect(payloadArg.details.pickupCompletion).toEqual(
                expect.objectContaining({
                    receivedBy: 'Joao Estoquista',
                    receivedByDocumentType: 'RG',
                    receivedByDocument: '98.765.432-00',
                    receivedByRelationCode: 'ESTOQUISTA',
                    receivedByRelationLabel: 'Estoquista',
                }),
            );
        });

        it('TRANSFER: pickupCompletion sem documento/relacao na origem nao ganha os campos', async () => {
            mockedUseParada.mockReturnValue(
                makeParadaContext({
                    completionRequirements: ALL_HIDDEN,
                    hasFormGroups: true,
                    photos: [],
                    signature: null,
                    pickupEvidence: {
                        receivedBy: 'Joao',
                        photoUrls: [],
                    },
                }),
            );

            const result = runHook('entrega');

            await act(async () => {
                await result.handleFinalizar();
            });

            const [payloadArg] = mockCompleteServiceWithDetailsAsync.mock.calls[0];
            expect(payloadArg.details.pickupCompletion).not.toHaveProperty('receivedByDocument');
            expect(payloadArg.details.pickupCompletion).not.toHaveProperty('receivedByRelationCode');
        });

        it('TRANSFER: pickupCompletion com relationCode sem relationLabel tambem nao envia nenhum dos dois', async () => {
            mockedUseParada.mockReturnValue(
                makeParadaContext({
                    completionRequirements: ALL_HIDDEN,
                    hasFormGroups: true,
                    photos: [],
                    signature: null,
                    pickupEvidence: {
                        receivedBy: 'Joao',
                        receivedByRelationCode: 'ESTOQUISTA',
                        // receivedByRelationLabel ausente de proposito.
                        photoUrls: [],
                    },
                }),
            );

            const result = runHook('entrega');

            await act(async () => {
                await result.handleFinalizar();
            });

            const [payloadArg] = mockCompleteServiceWithDetailsAsync.mock.calls[0];
            expect(payloadArg.details.pickupCompletion).not.toHaveProperty('receivedByRelationCode');
            expect(payloadArg.details.pickupCompletion).not.toHaveProperty('receivedByRelationLabel');
        });
    });

    // F5 (correção do review): `moneyChangedKeys()` saiu de `routeStopChangedKeys` (que
    // roda a cada reprojeção de ETA) e passou a ser chamada só nos pontos de
    // conclusão/insucesso — `invalidateQueries` deste hook é um deles.
    describe('cobrança na entrega (F5b)', () => {
        const comCobranca = (over: ParadaOverrides = {}) =>
            makeParadaContext({
                completionRequirements: ALL_HIDDEN,
                hasFormGroups: true,
                photos: [{ uri: 'a.jpg' }],
                signature: 'sig.png',
                service: { id: 'service-1', requiresPayment: true },
                paymentAmount: 'R$ 1.234,56',
                paymentMethod: 'CASH',
                ...over,
            });

        it('valor em CENTAVOS inteiros e a forma de pagamento vão no completion-details', async () => {
            mockedUseParada.mockReturnValue(comCobranca());
            const result = runHook('entrega');

            await act(async () => {
                await result.handleFinalizar();
            });

            expect(mockCompleteServiceWithDetailsAsync).toHaveBeenCalledWith(
                expect.objectContaining({
                    id: 'service-1',
                    details: expect.objectContaining({ receivedValue: 123456, paymentMethod: 'CASH' }),
                }),
            );
        });

        it('back recusa a conclusão: o toast mostra a frase do back, não o genérico', async () => {
            const frase =
                'Este pedido tem cobrança na entrega: conclua pela finalização com detalhes, informando o valor recebido e a forma de pagamento.';
            mockCompleteServiceWithDetailsAsync.mockRejectedValue({
                success: false,
                error: { code: 'SERVICE_REQUIRES_PAYMENT_DETAILS', message: frase },
            });
            mockedUseParada.mockReturnValue(comCobranca());
            const result = runHook('entrega');

            await act(async () => {
                await result.handleFinalizar();
            });

            expect(mockShowToast).toHaveBeenCalledWith({ message: frase, type: 'error' });
        });

        // Achado 4 da revisão final: o modal de erro do `useMutationService` repetia a frase
        // que o toast já mostra. Uma superfície só: o toast.
        it('back recusa a conclusão: a frase aparece uma vez só (toast), sem o modal de erro', async () => {
            const frase = 'receivedValue é obrigatório para pedido com cobrança.';
            mockCompleteServiceWithDetailsAsync.mockRejectedValue({ success: false, error: { code: 'BAD_REQUEST', message: frase } });
            mockedUseParada.mockReturnValue(comCobranca());
            const result = runHook('entrega');

            await act(async () => {
                await result.handleFinalizar();
            });

            expect(mockOpenModal).not.toHaveBeenCalled();
            const comFrase = mockShowToast.mock.calls.filter(([arg]) => arg?.message === frase);
            expect(comFrase).toEqual([[{ message: frase, type: 'error' }]]);
        });
    });

    describe('invalidação de dinheiro na conclusão (Task F5)', () => {
        it('invalidateQueries invalida carteira e financeiro, além das chaves da parada/rota', () => {
            const queryClient = new QueryClient();
            queryClient.setQueryData([KEY_WALLET, 'balance'], {});
            queryClient.setQueryData([KEY_FINANCE, 'payments', 'infinite', { startDate: '2026-09-01' }], {});

            mockedUseParada.mockReturnValue(makeParadaContext());
            const result = runHook('entrega', queryClient);

            act(() => {
                result.invalidateQueries();
            });

            expect(queryClient.getQueryState([KEY_WALLET, 'balance'])?.isInvalidated).toBe(true);
            expect(
                queryClient.getQueryState([KEY_FINANCE, 'payments', 'infinite', { startDate: '2026-09-01' }])?.isInvalidated,
            ).toBe(true);
            // Sem isto o timer de gc (5 min) segura o jest rodando este arquivo sozinho.
            queryClient.clear();
        });
    });
});

describe('useServiceCompletion — sem internet a conclusão vai para a fila (Task 11)', () => {
    const SERVICE = {
        id: 'service-1',
        serviceType: 'DELIVERY',
        status: 'IN_ATTENDANCE',
        updatedAt: '2026-12-16T10:00:00.000Z',
        confirmationCode: { requirePickupCode: false, requireDeliveryCode: true, allowCodeBypass: true, allowOfflineCheck: true },
    };
    const COMPLETO = {
        recipient: { tipo: 'cliente', nome: 'Fulano', tipoDocumento: 'CPF', numeroDocumento: '12345678900' },
        signature: 'data:image/png;base64,abc',
        photos: [
            { uri: 'file://ja-subiu.jpg', __s3Url: 'services/k0.jpg', __uploadStatus: 'uploaded' },
            { uri: 'file://local-1.jpg', __localUri: 'file://local-1.jpg', __uploadStatus: 'offline' },
            { uri: 'file://local-2.jpg', __localUri: 'file://local-2.jpg', __uploadStatus: 'offline' },
        ],
        service: SERVICE,
        deliveryCode: '57240',
        observation: 'Deixado na portaria',
    };

    let queryClient: QueryClient;
    beforeEach(() => {
        // Mutations como no app (`_layout.tsx`): sem rede falham na hora em vez de pausar.
        queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false }, mutations: { networkMode: 'always' } } });
        queryClient.setQueryData(['services', 'service-1'], { result: SERVICE });
        mockEnqueue.mockResolvedValue(undefined);
        mockBase64ToTempFile.mockResolvedValue('file:///cache/assinatura.png');
        mockUploadPhotos.mockClear();
        mockUploadSignature.mockClear();
    });
    afterEach(() => {
        onlineManager.setOnline(true);
        queryClient.clear();
        mockedUseParada.mockReset();
        mockCompleteServiceWithDetailsAsync.mockReset();
        mockShowToast.mockReset();
        mockEnqueue.mockReset();
        mockUploadPhotos.mockClear();
        mockUploadSignature.mockClear();
        mockBase64ToTempFile.mockReset();
        mockUploadPhotoUris.mockReset();
    });

    async function finalizar(ctx: ReturnType<typeof makeParadaContext>) {
        mockedUseParada.mockReturnValue(ctx);
        const result = runHook('entrega', queryClient);
        await act(async () => {
            await result.handleFinalizar();
        });
    }

    it('offline: "Finalizar" enfileira SERVICE_COMPLETION com fotos e assinatura em localFiles, sem subir nada, e mostra o sucesso', async () => {
        onlineManager.setOnline(false);
        const ctx = makeParadaContext(COMPLETO);

        await finalizar(ctx);

        expect(mockCompleteServiceWithDetailsAsync).not.toHaveBeenCalled();
        expect(mockUploadPhotos).not.toHaveBeenCalled();
        expect(mockUploadSignature).not.toHaveBeenCalled();
        expect(mockEnqueue).toHaveBeenCalledTimes(1);
        const [qc, input, owner] = mockEnqueue.mock.calls[0];
        expect(qc).toBe(queryClient);
        expect(owner).toBe('tenant-1:driver-1');
        expect(input).toEqual({
            kind: 'SERVICE_COMPLETION',
            routingId: 'rota-1',
            serviceId: 'service-1',
            baseUpdatedAt: '2026-12-16T10:00:00.000Z',
            payload: {
                notes: 'Deixado na portaria',
                receivedBy: 'Fulano',
                receivedByDocumentType: 'CPF',
                receivedByDocument: '12345678900',
                photoProof: 'services/k0.jpg',
                deliveryCode: '57240',
            },
            localFiles: [
                { field: 'photoProof', uris: ['file://local-1.jpg', 'file://local-2.jpg'] },
                { field: 'customerSignature', uris: ['file:///cache/assinatura.png'] },
            ],
            occurredAt: expect.any(String),
        });
        expect(mockBase64ToTempFile).toHaveBeenCalledWith('data:image/png;base64,abc', expect.stringMatching(/\.png$/));
        expect(ctx.setShowSuccess).toHaveBeenCalledWith(true);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('online com ação anterior desta rota na fila: a conclusão vai para a fila atrás dela, sem subir nem chamar a API', async () => {
        trackPendingRouteAction(queryClient, 'fila-1', { kind: 'SERVICE_START', routingId: 'rota-1', serviceId: 'service-0' });
        try {
            const ctx = makeParadaContext({ ...COMPLETO, signature: 'services/assinatura.png' });
            await finalizar(ctx);
            expect(mockCompleteServiceWithDetailsAsync).not.toHaveBeenCalled();
            expect(mockUploadPhotos).not.toHaveBeenCalled();
            expect(mockEnqueue).toHaveBeenCalledWith(
                queryClient,
                expect.objectContaining({
                    kind: 'SERVICE_COMPLETION',
                    routingId: 'rota-1',
                    payload: expect.objectContaining({ photoProof: 'services/k0.jpg' }),
                    localFiles: [{ field: 'photoProof', uris: ['file://local-1.jpg', 'file://local-2.jpg'] }],
                }),
                'tenant-1:driver-1',
            );
            expect(ctx.setShowSuccess).toHaveBeenCalledWith(true);
        } finally {
            settleRouteAction(queryClient, 'fila-1');
        }
    });

    it('online com a fila da rota pendente e uma foto ainda subindo: não trava em "Aguarde o upload", vai do aparelho pela fila', async () => {
        trackPendingRouteAction(queryClient, 'fila-1', { kind: 'SERVICE_START', routingId: 'rota-1', serviceId: 'service-0' });
        try {
            const ctx = makeParadaContext({
                ...COMPLETO,
                signature: 'services/assinatura.png',
                photos: [{ uri: 'file://subindo.jpg', __localUri: 'file://subindo.jpg', __uploadStatus: 'uploading' }],
            });
            await finalizar(ctx);
            expect(mockShowToast).not.toHaveBeenCalledWith(expect.objectContaining({ message: 'Aguarde o upload das fotos terminar antes de finalizar.' }));
            expect(mockEnqueue).toHaveBeenCalledWith(
                queryClient,
                expect.objectContaining({
                    kind: 'SERVICE_COMPLETION',
                    localFiles: [{ field: 'photoProof', uris: ['file://subindo.jpg'] }],
                }),
                'tenant-1:driver-1',
            );
            expect(ctx.setShowSuccess).toHaveBeenCalledWith(true);
        } finally {
            settleRouteAction(queryClient, 'fila-1');
        }
    });

    it('online com a fila vazia e uma foto ainda subindo: continua esperando o upload', async () => {
        const ctx = makeParadaContext({
            ...COMPLETO,
            signature: 'services/assinatura.png',
            photos: [{ uri: 'file://subindo.jpg', __localUri: 'file://subindo.jpg', __uploadStatus: 'uploading' }],
        });
        await finalizar(ctx);
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Aguarde o upload das fotos terminar antes de finalizar.', type: 'error' });
        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(mockCompleteServiceWithDetailsAsync).not.toHaveBeenCalled();
    });

    it('a conclusão cai por rede depois do timeout: a hora do fato é a do toque em "Finalizar"', async () => {
        jest.useFakeTimers({ now: new Date('2026-12-16T12:00:00.000Z'), doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask', 'setInterval'] });
        try {
            mockCompleteServiceWithDetailsAsync.mockImplementation(async () => {
                jest.setSystemTime(new Date('2026-12-16T12:01:00.000Z'));
                throw { success: false, error: { message: 'Sem conexão', code: 'AU-000' } };
            });
            const ctx = makeParadaContext({ ...COMPLETO, signature: 'services/assinatura.png' });
            await finalizar(ctx);
            expect(mockEnqueue).toHaveBeenCalledWith(
                queryClient,
                expect.objectContaining({ kind: 'SERVICE_COMPLETION', occurredAt: '2026-12-16T12:00:00.000Z' }),
                'tenant-1:driver-1',
            );
        } finally {
            jest.useRealTimers();
        }
    });

    it('online, mas a conclusão falha por rede: enfileira e segue como em sucesso, sem toast de erro', async () => {
        mockCompleteServiceWithDetailsAsync.mockRejectedValue({ success: false, error: { message: 'Sem conexão', code: 'AU-000' } });
        const ctx = makeParadaContext({ ...COMPLETO, signature: 'services/assinatura.png' });

        await finalizar(ctx);

        expect(mockCompleteServiceWithDetailsAsync).toHaveBeenCalledTimes(1);
        expect(mockEnqueue).toHaveBeenCalledWith(
            queryClient,
            expect.objectContaining({
                kind: 'SERVICE_COMPLETION',
                payload: expect.objectContaining({ customerSignature: 'services/assinatura.png', photoProof: 'services/k0.jpg' }),
                localFiles: [{ field: 'photoProof', uris: ['file://local-1.jpg', 'file://local-2.jpg'] }],
            }),
            'tenant-1:driver-1',
        );
        expect(ctx.setShowSuccess).toHaveBeenCalledWith(true);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('online, mas a subida das fotos cai por rede: não conclui sem as fotos, vai para a fila com os arquivos do aparelho', async () => {
        mockUploadPhotos.mockRejectedValueOnce({ success: false, error: { message: 'Sem conexão', code: 'AU-000' } });
        const ctx = makeParadaContext({ ...COMPLETO, signature: 'services/assinatura.png' });

        await finalizar(ctx);

        expect(mockCompleteServiceWithDetailsAsync).not.toHaveBeenCalled();
        expect(mockEnqueue).toHaveBeenCalledWith(
            queryClient,
            expect.objectContaining({
                kind: 'SERVICE_COMPLETION',
                payload: expect.objectContaining({ photoProof: 'services/k0.jpg' }),
                localFiles: [{ field: 'photoProof', uris: ['file://local-1.jpg', 'file://local-2.jpg'] }],
            }),
            'tenant-1:driver-1',
        );
        expect(ctx.setShowSuccess).toHaveBeenCalledWith(true);
    });

    it('online, recusa do servidor (4xx): não enfileira e mostra a frase do back', async () => {
        mockCompleteServiceWithDetailsAsync.mockRejectedValue({ success: false, error: { message: 'Pedido cancelado', code: 'X' }, response: { status: 409 } });
        const ctx = makeParadaContext({ ...COMPLETO, signature: 'services/assinatura.png' });

        await finalizar(ctx);

        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(ctx.setShowSuccess).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Pedido cancelado', type: 'error' });
    });

    it('código de entrega com a conferência offline desligada: offline bloqueia', async () => {
        onlineManager.setOnline(false);
        const service = { ...SERVICE, confirmationCode: { ...SERVICE.confirmationCode, allowOfflineCheck: false } };
        const ctx = makeParadaContext({ ...COMPLETO, service });

        await finalizar(ctx);

        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(ctx.setShowSuccess).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Esta parada exige conexão para conferir o código.', type: 'error' });
    });

    it('online, código de entrega que só o servidor confere e ação anterior desta rota na fila: pede o envio, a fila esvazia e a conclusão vai online', async () => {
        trackPendingRouteAction(queryClient, 'fila-1', { kind: 'SERVICE_START', routingId: 'rota-1', serviceId: 'service-0' });
        const drenagem = jest.fn(() => settleRouteAction(queryClient, 'fila-1'));
        const parar = subscribeOutboxDrainRequests(drenagem);
        try {
            mockCompleteServiceWithDetailsAsync.mockResolvedValue({});
            const service = { ...SERVICE, confirmationCode: { ...SERVICE.confirmationCode, allowOfflineCheck: false } };
            const ctx = makeParadaContext({ ...COMPLETO, service, signature: 'services/assinatura.png' });
            await finalizar(ctx);
            expect(drenagem).toHaveBeenCalledTimes(1);
            expect(mockCompleteServiceWithDetailsAsync).toHaveBeenCalledWith(
                expect.objectContaining({ id: 'service-1', details: expect.objectContaining({ deliveryCode: '57240' }) }),
            );
            expect(mockEnqueue).not.toHaveBeenCalled();
            expect(mockShowToast).not.toHaveBeenCalled();
            expect(ctx.setShowSuccess).toHaveBeenCalledWith(true);
        } finally {
            parar();
            settleRouteAction(queryClient, 'fila-1');
        }
    });

    it('online, código de entrega que só o servidor confere e a fila da rota não esvazia: avisa que ainda está enviando, sem fila e sem API', async () => {
        trackPendingRouteAction(queryClient, 'fila-1', { kind: 'SERVICE_START', routingId: 'rota-1', serviceId: 'service-0' });
        const drenagem = jest.fn();
        const parar = subscribeOutboxDrainRequests(drenagem);
        try {
            const service = { ...SERVICE, confirmationCode: { ...SERVICE.confirmationCode, allowOfflineCheck: false } };
            const ctx = makeParadaContext({ ...COMPLETO, service, signature: 'services/assinatura.png' });
            await finalizar(ctx);
            expect(drenagem).toHaveBeenCalledTimes(1);
            expect(mockCompleteServiceWithDetailsAsync).not.toHaveBeenCalled();
            expect(mockUploadPhotos).not.toHaveBeenCalled();
            expect(mockEnqueue).not.toHaveBeenCalled();
            expect(ctx.setShowSuccess).not.toHaveBeenCalled();
            expect(mockShowToast).toHaveBeenCalledWith({
                message: 'Ainda enviando o que você fez antes nesta rota. Tente de novo em instantes.',
                type: 'error',
            });
            expect(ctx.setFinalizing).not.toHaveBeenLastCalledWith(true);
        } finally {
            parar();
            settleRouteAction(queryClient, 'fila-1');
        }
    });

    it('código de entrega dispensado por motivo: offline segue mesmo com a conferência desligada', async () => {
        onlineManager.setOnline(false);
        const service = { ...SERVICE, confirmationCode: { ...SERVICE.confirmationCode, allowOfflineCheck: false } };
        const ctx = makeParadaContext({ ...COMPLETO, service, deliveryCode: '', bypassReasonCode: 'CLIENTE_AUSENTE' });

        await finalizar(ctx);

        expect(mockEnqueue).toHaveBeenCalledWith(
            queryClient,
            expect.objectContaining({ payload: expect.objectContaining({ reasonCode: 'CLIENTE_AUSENTE' }) }),
            'tenant-1:driver-1',
        );
    });

    it('TRANSFER offline: fotos e assinatura da coleta na origem vão em pickupCompletion.*', async () => {
        onlineManager.setOnline(false);
        mockBase64ToTempFile.mockImplementation(async (b64: string) =>
            b64.includes('origem') ? 'file:///cache/assinatura-origem.png' : 'file:///cache/assinatura.png',
        );
        const ctx = makeParadaContext({
            ...COMPLETO,
            service: { ...SERVICE, serviceType: 'TRANSFER' },
            pickupEvidence: {
                receivedBy: 'Beltrano',
                signatureUrl: 'data:image/png;base64,origem',
                photoUrls: ['services/origem-0.jpg'],
                localPhotoUris: ['file://origem-1.jpg'],
            },
        });

        await finalizar(ctx);

        const input = mockEnqueue.mock.calls[0][1];
        expect(input.payload.pickupCompletion).toEqual({ receivedBy: 'Beltrano', photoProof: 'services/origem-0.jpg' });
        expect(input.localFiles).toEqual([
            { field: 'photoProof', uris: ['file://local-1.jpg', 'file://local-2.jpg'] },
            { field: 'customerSignature', uris: ['file:///cache/assinatura.png'] },
            { field: 'pickupCompletion.photoProof', uris: ['file://origem-1.jpg'] },
            { field: 'pickupCompletion.customerSignature', uris: ['file:///cache/assinatura-origem.png'] },
        ]);
    });

    // Sem sinal na origem, com sinal no destino: as fotos da coleta ficaram só no aparelho.
    const TRANSFER_COLETA_OFFLINE = {
        ...COMPLETO,
        signature: 'services/assinatura.png',
        photos: [{ uri: 'file://ja-subiu.jpg', __s3Url: 'services/k0.jpg', __uploadStatus: 'uploaded' }],
        service: { ...SERVICE, serviceType: 'TRANSFER' },
        pickupEvidence: {
            receivedBy: 'Beltrano',
            photoUrls: ['services/origem-0.jpg'],
            localPhotoUris: ['file://origem-1.jpg', 'file://origem-2.jpg'],
        },
    };

    it('TRANSFER, coleta offline e finalização online: sobe as fotos da coleta e elas entram em pickupCompletion.photoProof, na ordem', async () => {
        mockUploadPhotoUris.mockResolvedValue(['services/origem-1.jpg', 'services/origem-2.jpg']);
        mockCompleteServiceWithDetailsAsync.mockResolvedValue({});
        const ctx = makeParadaContext(TRANSFER_COLETA_OFFLINE);

        await finalizar(ctx);

        expect(mockUploadPhotoUris).toHaveBeenCalledWith(['file://origem-1.jpg', 'file://origem-2.jpg'], 'service-1');
        expect(mockEnqueue).not.toHaveBeenCalled();
        const details = mockCompleteServiceWithDetailsAsync.mock.calls[0][0].details;
        expect(details.pickupCompletion.photoProof).toBe('services/origem-0.jpg,services/origem-1.jpg,services/origem-2.jpg');
        expect(ctx.setShowSuccess).toHaveBeenCalledWith(true);
    });

    it('TRANSFER, a subida das fotos da coleta cai por rede: a conclusão inteira vai para a fila com as fotos do aparelho', async () => {
        mockUploadPhotoUris.mockRejectedValue({ success: false, error: { message: 'Sem conexão', code: 'AU-000' } });
        const ctx = makeParadaContext(TRANSFER_COLETA_OFFLINE);

        await finalizar(ctx);

        expect(mockCompleteServiceWithDetailsAsync).not.toHaveBeenCalled();
        const input = mockEnqueue.mock.calls[0][1];
        expect(input.payload.pickupCompletion).toEqual({ receivedBy: 'Beltrano', photoProof: 'services/origem-0.jpg' });
        expect(input.localFiles).toEqual([
            { field: 'pickupCompletion.photoProof', uris: ['file://origem-1.jpg', 'file://origem-2.jpg'] },
        ]);
        expect(ctx.setShowSuccess).toHaveBeenCalledWith(true);
        expect(mockShowToast).not.toHaveBeenCalled();
    });

    it('TRANSFER, fotos da coleta sobem mas a conclusão cai por rede: na fila elas vão pela chave, sem repetir o arquivo', async () => {
        mockUploadPhotoUris.mockResolvedValue(['services/origem-1.jpg', 'services/origem-2.jpg']);
        mockCompleteServiceWithDetailsAsync.mockRejectedValue({ success: false, error: { message: 'Sem conexão', code: 'AU-000' } });
        const ctx = makeParadaContext(TRANSFER_COLETA_OFFLINE);

        await finalizar(ctx);

        const input = mockEnqueue.mock.calls[0][1];
        expect(input.payload.pickupCompletion.photoProof).toBe('services/origem-0.jpg,services/origem-1.jpg,services/origem-2.jpg');
        expect(input.localFiles).toBeUndefined();
    });
});
