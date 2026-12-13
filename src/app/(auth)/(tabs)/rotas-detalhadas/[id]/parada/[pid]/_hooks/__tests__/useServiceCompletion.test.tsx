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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import type { CompletionRequirements, FlowCompletionRequirements } from '@/domain/agility/company/completionRequirements';
import { resolveCompletionRequirements } from '@/domain/agility/company/completionRequirements';
import { KEY_FINANCE, KEY_WALLET } from '@/domain/queryKeys';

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
jest.mock('@/domain/agility/service/serviceUploadUtils', () => ({
    uploadMultipleServicePhotos: jest.fn().mockResolvedValue([]),
    uploadBase64Signature: jest.fn().mockResolvedValue(null),
}));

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
        notes?: string;
    } | null;
    /** O pedido tem formulario proprio vinculado (`service.formGroupIds`). */
    hasFormGroups?: boolean;
    /** Pedido carregado no contexto (só os campos que o hook lê). */
    service?: Record<string, unknown> | null;
    paymentAmount?: string;
    paymentMethod?: string | null;
}

/** Contexto mínimo que `useServiceCompletion` + `useServiceUpload` precisam. */
function makeParadaContext(overrides: ParadaOverrides = {}) {
    return {
        service: overrides.service ?? null,
        serviceId: 'service-1',
        rotaId: 'rota-1',
        recipient: overrides.recipient ?? null,
        observation: '',
        checklist: {},
        finalizing: false,
        setFinalizing: jest.fn(),
        setShowSuccess: jest.fn(),
        resetState: jest.fn(),
        photos: overrides.photos ?? [],
        paymentAmount: overrides.paymentAmount ?? '',
        paymentMethod: overrides.paymentMethod ?? null,
        pickupEvidence: overrides.pickupEvidence ?? null,
        deliveryCode: '',
        bypassReasonCode: null,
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
        });
    });
});
