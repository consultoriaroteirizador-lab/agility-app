/**
 * Formulário pré-rota. Camada HTTP (ver `test/README.md`): os hooks de rota, de formulário e de resposta, os
 * services, as APIs e os interceptors do `apiConfig` são os reais; o servidor é o `setupFakeApi`. Os testes conferem
 * o que vai para o servidor (`POST /form-group-answers` com o `clientActionId`, `PATCH /routings/:id/start`) e a
 * ordem das duas chamadas.
 *
 * Continuam mockados: a casca visual (`@/components`, que arrasta WebView e GPS pelo barrel, e o campo de pergunta,
 * capturado para o teste digitar), o router, o toast e a fila offline (`useQueueRouteAction`, que grava em disco).
 */
import React from 'react';

import { onlineManager, type QueryClient } from '@tanstack/react-query';
import { act } from 'react-test-renderer';

import { KEY_FORM_GROUPS, KEY_ROUTINGS } from '@/domain/queryKeys';
import { settleRouteAction, trackPendingRouteAction } from '@/services/offline/localProjection';
import { fail, networkError, ok, setupFakeApi } from '@test/http/fakeApi';
import { createTestQueryClient, flush, renderWithProviders } from '@test/render';

import { PreRotaFormulario } from '../PreRotaFormulario';

// Sem JSX nas fábricas: o React Compiler injetaria o cache `_c`, que o jest.mock recusa.
jest.mock('@/components', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    const casca = (props: { children?: unknown; title?: unknown }) => createElement(View, null, props.title, props.children);
    const button = (props: { title: string; disabled?: boolean; onPress: () => void }) => {
        mockButtons[props.title] = props;
        return null;
    };
    return { ActivityIndicator: () => null, Box: casca, Button: button, ScreenBase: casca, Text: casca };
});
let mockButtons: Record<string, { disabled?: boolean; onPress: () => void }> = {};
jest.mock('@/components/Button/ButtonBack', () => ({ ButtonBack: () => null }));
jest.mock('../../parada/[pid]/_components/shared/DynamicQuestionInput', () => ({
    DynamicQuestionInput: (props: { question: { id: string }; onChange: (id: string, v: string) => void }) => {
        mockInputs[props.question.id] = props.onChange;
        return null;
    },
}));
let mockInputs: Record<string, (id: string, v: string) => void> = {};

const mockBack = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ back: mockBack }) }));
const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));

// O uuid do expo-crypto vem vazio do mock nativo do jest-expo.
let mockUuidSeq = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `uuid-${++mockUuidSeq}` }));

const mockQueue = jest.fn();
jest.mock('@/services/offline/useQueueRouteAction', () => ({ useQueueRouteAction: () => mockQueue }));

const FORM_GROUP = {
    id: 'fg-1',
    name: 'Saída',
    forms: [{ id: 'f-1', formGroupId: 'fg-1', title: 'A', questions: [{ id: 'q-1', formId: 'f-1', text: 'Pneus?', responseType: 'TEXT', options: null }] }],
};
const ROTA_PENDENTE = { id: 'r-1', preRouteForm: { formGroupId: 'fg-1', formGroupName: 'Saída', status: 'PENDING' } };
const ROTA_LIBERADA = { id: 'r-1', preRouteForm: { formGroupId: 'fg-1', formGroupName: 'Saída', status: 'WAIVED' } };

const ROTA = '/routings/:id';
const FORMULARIO = '/form-groups/:id';
const RESPOSTA = '/form-group-answers';
const INICIO = '/routings/:id/start';

const http = setupFakeApi();
let queryClient: QueryClient;

/** O que foi ao servidor além das leituras, na ordem. */
const escritas = () => http.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`);

/** Rota e formulário já no aparelho (a pré-carga), como o app tem depois de abrir a rota com rede. */
function preCarregar({ formulario = true }: { formulario?: boolean } = {}) {
    queryClient.setQueryData([KEY_ROUTINGS, 'r-1'], { success: true, result: ROTA_PENDENTE });
    if (formulario) queryClient.setQueryData([KEY_FORM_GROUPS, 'fg-1'], { success: true, result: FORM_GROUP });
}

const render = async () => {
    const r = await renderWithProviders(<PreRotaFormulario routeId="r-1" />, { queryClient });
    await flush();
    return r;
};

beforeEach(() => {
    jest.clearAllMocks();
    mockButtons = {};
    mockInputs = {};
    queryClient = createTestQueryClient();
    http.on('GET', ROTA, ok(ROTA_PENDENTE));
    http.on('GET', FORMULARIO, ok(FORM_GROUP));
    http.on('POST', RESPOSTA, ok({ id: 'resposta-1' }, 201));
    http.on('PATCH', INICIO, ok({ id: 'r-1', status: 'IN_PROGRESS' }));
    mockQueue.mockResolvedValue(undefined);
});

afterEach(() => onlineManager.setOnline(true));

describe('PreRotaFormulario (item 14)', () => {
    it('obrigatória vazia trava o envio', async () => {
        await render();
        expect(mockButtons['Enviar e iniciar rota'].disabled).toBe(true);
    });

    it('enviar grava a resposta com ROUTING e depois inicia a rota', async () => {
        await render();
        act(() => mockInputs['q-1']('q-1', 'Sim'));

        await act(async () => {
            mockButtons['Enviar e iniciar rota'].onPress();
        });
        await flush();

        // A ordem importa: a rota só inicia depois de o servidor gravar a resposta.
        expect(escritas()).toEqual(['POST /form-group-answers', 'PATCH /routings/r-1/start']);
        expect(http.lastCall('POST', RESPOSTA)?.body).toEqual({
            formGroupId: 'fg-1',
            respondedAt: expect.any(String),
            entityType: 'ROUTING',
            entityId: 'r-1',
            formAnswers: [{ formId: 'f-1', answers: [{ questionId: 'q-1', value: 'Sim' }] }],
            clientActionId: expect.any(String),
        });
    });

    it('falha ao gravar não inicia e avisa', async () => {
        http.on('POST', RESPOSTA, fail(500, 'INTERNAL_ERROR', 'Erro interno'));
        await render();
        act(() => mockInputs['q-1']('q-1', 'Sim'));

        await act(async () => {
            mockButtons['Enviar e iniciar rota'].onPress();
        });
        await flush();

        expect(escritas()).toEqual(['POST /form-group-answers']);
        expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
        expect(mockQueue).not.toHaveBeenCalled();
    });

    it('rota iniciada volta para a tela da rota', async () => {
        http.on('GET', ROTA, ok(ROTA_LIBERADA));
        await render();

        await act(async () => mockButtons['Iniciar rota'].onPress());
        await flush();

        expect(mockBack).toHaveBeenCalled();
    });

    it('servidor recusa o início: não volta e avisa', async () => {
        http.on('GET', ROTA, ok(ROTA_LIBERADA));
        http.on('PATCH', INICIO, fail(409, 'ROUTING_ALREADY_STARTED', 'Rota já iniciada'));
        await render();

        await act(async () => mockButtons['Iniciar rota'].onPress());
        await flush();

        expect(mockBack).not.toHaveBeenCalled();
        expect(mockQueue).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Não foi possível iniciar a rota. Tente novamente.', type: 'error' });
    });

    it('já liberada pela central oferece iniciar direto, sem formulário', async () => {
        http.on('GET', ROTA, ok(ROTA_LIBERADA));
        await render();

        expect(mockButtons['Enviar e iniciar rota']).toBeUndefined();
        await act(async () => mockButtons['Iniciar rota'].onPress());
        await flush();

        expect(escritas()).toEqual(['PATCH /routings/r-1/start']);
        // Liberada, o formulário nem é buscado.
        expect(http.callsTo('GET', FORMULARIO)).toEqual([]);
    });
});

describe('PreRotaFormulario sem rede (Task 11)', () => {
    const FORM_ANSWER = {
        id: expect.any(String),
        kind: 'FORM_ANSWER',
        routingId: 'r-1',
        payload: {
            formGroupId: 'fg-1',
            respondedAt: expect.any(String),
            entityType: 'ROUTING',
            entityId: 'r-1',
            formAnswers: [{ formId: 'f-1', answers: [{ questionId: 'q-1', value: 'Sim' }] }],
        },
        occurredAt: expect.any(String),
    };
    const ROUTING_START = { kind: 'ROUTING_START', routingId: 'r-1', payload: {}, occurredAt: expect.any(String) };

    const enviar = async () => {
        await render();
        act(() => mockInputs['q-1']('q-1', 'Sim'));
        await act(async () => {
            await mockButtons['Enviar e iniciar rota'].onPress();
        });
        await flush();
    };

    it('offline: a resposta e o início entram na fila em sequência (FORM_ANSWER, depois ROUTING_START) e volta', async () => {
        preCarregar();
        onlineManager.setOnline(false);

        await enviar();

        expect(http.calls).toEqual([]);
        expect(mockQueue.mock.calls).toEqual([[FORM_ANSWER], [ROUTING_START]]);
        expect(mockBack).toHaveBeenCalled();
    });

    it('online, a resposta cai por rede: as duas vão para a fila e o início online não é tentado antes da resposta', async () => {
        http.on('POST', RESPOSTA, networkError());

        await enviar();

        expect(escritas()).toEqual(['POST /form-group-answers']);
        expect(mockQueue.mock.calls).toEqual([[FORM_ANSWER], [ROUTING_START]]);
        expect(mockShowToast).not.toHaveBeenCalled();
        expect(mockBack).toHaveBeenCalled();
        // O servidor pode ter gravado antes de a resposta se perder: a fila repete com o MESMO id que saiu no corpo.
        const enviado = http.lastCall('POST', RESPOSTA)?.body as { clientActionId?: unknown };
        expect(typeof enviado.clientActionId).toBe('string');
        expect(mockQueue.mock.calls[0][0].id).toBe(enviado.clientActionId);
        expect(mockQueue.mock.calls[0][0].payload).not.toHaveProperty('clientActionId');
    });

    it('online com ação desta rota ainda na fila: resposta e início vão para a fila atrás dela, sem chamar a API', async () => {
        trackPendingRouteAction(queryClient, 'fila-1', { kind: 'FORM_ANSWER', routingId: 'r-1' });
        try {
            await enviar();
            expect(escritas()).toEqual([]);
            expect(mockQueue.mock.calls).toEqual([[FORM_ANSWER], [ROUTING_START]]);
        } finally {
            settleRouteAction(queryClient, 'fila-1');
        }
    });

    it('online, a resposta grava e o início cai por rede: só o início vai para a fila', async () => {
        http.on('PATCH', INICIO, networkError());

        await enviar();

        expect(escritas()).toEqual(['POST /form-group-answers', 'PATCH /routings/r-1/start']);
        expect(mockQueue.mock.calls).toEqual([[ROUTING_START]]);
        expect(mockShowToast).not.toHaveBeenCalled();
        expect(mockBack).toHaveBeenCalled();
    });
});

describe('PreRotaFormulario: formulário pendente que não está no aparelho', () => {
    it('sem rede: avisa "Disponível só com internet." e não oferece iniciar a rota', async () => {
        preCarregar({ formulario: false });
        onlineManager.setOnline(false);
        const { text } = await render();

        expect(text()).toContain('Disponível só com internet.');
        expect(text()).not.toContain('já foi respondido');
        expect(mockButtons['Iniciar rota']).toBeUndefined();
        expect(mockButtons['Enviar e iniciar rota']).toBeUndefined();
        expect(http.calls).toEqual([]);
    });

    it('sem rede com o formulário no aparelho (pré-carga): o formulário aparece', async () => {
        preCarregar();
        onlineManager.setOnline(false);
        await render();
        expect(mockButtons['Enviar e iniciar rota']).toBeDefined();
    });

    it('a rede volta com a tela aberta: busca o formulário e sai do aviso', async () => {
        preCarregar({ formulario: false });
        onlineManager.setOnline(false);
        const { text } = await render();
        expect(text()).toContain('Disponível só com internet.');

        act(() => onlineManager.setOnline(true));
        await flush();

        expect(http.callsTo('GET', FORMULARIO).map((c) => c.path)).toEqual(['/form-groups/fg-1']);
        expect(text()).not.toContain('Disponível só com internet.');
        expect(mockButtons['Enviar e iniciar rota']).toBeDefined();
    });

    it('com rede, formulário que o servidor não devolve: o comportamento de hoje (mensagem de já respondido e "Iniciar rota")', async () => {
        http.on('GET', FORMULARIO, fail(404, 'NOT_FOUND', 'Formulário não encontrado'));
        const { text } = await render();
        expect(text()).toContain('já foi respondido');
        expect(mockButtons['Iniciar rota']).toBeDefined();
    });
});
