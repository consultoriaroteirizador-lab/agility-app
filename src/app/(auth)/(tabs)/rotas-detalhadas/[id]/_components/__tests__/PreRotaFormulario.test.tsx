import React from 'react';

import { onlineManager, QueryClient } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { settleRouteAction, trackPendingRouteAction } from '@/services/offline/localProjection';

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

let mockRouting: any;
jest.mock('@/domain/agility/routing/useCase/useFindOneRouting', () => ({
    useFindOneRouting: () => ({ routing: mockRouting, isLoading: false }),
}));
const mockStart = jest.fn();
let startOptions: any;
jest.mock('@/domain/agility/routing/useCase/useStartRouting', () => ({
    useStartRouting: (opts: any) => {
        startOptions = opts;
        return { startRouting: mockStart, isLoading: false };
    },
}));
const FORM_GROUP = {
    id: 'fg-1',
    name: 'Saída',
    forms: [{ id: 'f-1', formGroupId: 'fg-1', title: 'A', questions: [{ id: 'q-1', formId: 'f-1', text: 'Pneus?', responseType: 'TEXT', options: null }] }],
};
let mockFormGroup: typeof FORM_GROUP | null = FORM_GROUP;
jest.mock('@/domain/agility/form-group/useCase/useFindFormGroup', () => ({
    useFindFormGroup: () => ({ formGroup: mockFormGroup, isLoading: false }),
}));
// O uuid do expo-crypto vem vazio do mock nativo do jest-expo.
let mockUuidSeq = 0;
jest.mock('expo-crypto', () => ({ randomUUID: () => `uuid-${++mockUuidSeq}` }));
const mockCreateAnswer = jest.fn();
jest.mock('@/domain/agility/form-group-answer/useCase/useCreateFormGroupAnswer', () => ({
    useCreateFormGroupAnswer: () => ({ createFormGroupAnswer: mockCreateAnswer, isLoading: false }),
}));

const mockQueue = jest.fn();
jest.mock('@/services/offline/useQueueRouteAction', () => ({ useQueueRouteAction: () => mockQueue }));

const render = () => {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(<PreRotaFormulario routeId="r-1" />);
    });
    return tree;
};

beforeEach(() => {
    jest.clearAllMocks();
    mockButtons = {};
    mockInputs = {};
    mockFormGroup = FORM_GROUP;
    mockRouting = { id: 'r-1', preRouteForm: { formGroupId: 'fg-1', formGroupName: 'Saída', status: 'PENDING' } };
    mockCreateAnswer.mockResolvedValue({});
    mockQueue.mockResolvedValue(undefined);
});

afterEach(() => onlineManager.setOnline(true));

describe('PreRotaFormulario (item 14)', () => {
    it('obrigatória vazia trava o envio', () => {
        render();
        expect(mockButtons['Enviar e iniciar rota'].disabled).toBe(true);
    });

    it('enviar grava a resposta com ROUTING e depois inicia a rota', async () => {
        render();
        act(() => mockInputs['q-1']('q-1', 'Sim'));

        await act(async () => {
            mockButtons['Enviar e iniciar rota'].onPress();
        });

        expect(mockCreateAnswer).toHaveBeenCalledWith(
            expect.objectContaining({
                formGroupId: 'fg-1',
                entityType: 'ROUTING',
                entityId: 'r-1',
                formAnswers: [{ formId: 'f-1', answers: [{ questionId: 'q-1', value: 'Sim' }] }],
            }),
        );
        expect(mockStart).toHaveBeenCalledWith('r-1');
        expect(mockCreateAnswer.mock.invocationCallOrder[0]).toBeLessThan(mockStart.mock.invocationCallOrder[0]);
    });

    it('falha ao gravar não inicia e avisa', async () => {
        mockCreateAnswer.mockRejectedValue(new Error('rede'));
        render();
        act(() => mockInputs['q-1']('q-1', 'Sim'));

        await act(async () => {
            mockButtons['Enviar e iniciar rota'].onPress();
        });

        expect(mockStart).not.toHaveBeenCalled();
        expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    });

    it('rota iniciada volta para a tela da rota', () => {
        render();
        act(() => startOptions.onSuccess());
        expect(mockBack).toHaveBeenCalled();
    });

    it('já liberada pela central oferece iniciar direto, sem formulário', () => {
        mockRouting = { id: 'r-1', preRouteForm: { formGroupId: 'fg-1', formGroupName: 'Saída', status: 'WAIVED' } };
        render();

        expect(mockButtons['Enviar e iniciar rota']).toBeUndefined();
        act(() => mockButtons['Iniciar rota'].onPress());
        expect(mockStart).toHaveBeenCalledWith('r-1');
        expect(mockCreateAnswer).not.toHaveBeenCalled();
    });
});

describe('PreRotaFormulario sem rede (Task 11)', () => {
    const ERRO_DE_REDE = { success: false, error: { message: 'Sem conexão', code: 'AU-000' } };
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
        render();
        act(() => mockInputs['q-1']('q-1', 'Sim'));
        await act(async () => {
            await mockButtons['Enviar e iniciar rota'].onPress();
        });
    };

    it('offline: a resposta e o início entram na fila em sequência (FORM_ANSWER, depois ROUTING_START) e volta', async () => {
        onlineManager.setOnline(false);

        await enviar();

        expect(mockCreateAnswer).not.toHaveBeenCalled();
        expect(mockStart).not.toHaveBeenCalled();
        expect(mockQueue.mock.calls).toEqual([[FORM_ANSWER], [ROUTING_START]]);
        expect(mockBack).toHaveBeenCalled();
    });

    it('online, a resposta cai por rede: as duas vão para a fila e o início online não é tentado antes da resposta', async () => {
        mockCreateAnswer.mockRejectedValue(ERRO_DE_REDE);

        await enviar();

        expect(mockStart).not.toHaveBeenCalled();
        expect(mockQueue.mock.calls).toEqual([[FORM_ANSWER], [ROUTING_START]]);
        expect(mockShowToast).not.toHaveBeenCalled();
        expect(mockBack).toHaveBeenCalled();
        // O servidor pode ter gravado antes de a resposta se perder: a fila repete com o MESMO id.
        const enviado = mockCreateAnswer.mock.calls[0][0];
        expect(typeof enviado.clientActionId).toBe('string');
        expect(mockQueue.mock.calls[0][0].id).toBe(enviado.clientActionId);
        expect(mockQueue.mock.calls[0][0].payload).not.toHaveProperty('clientActionId');
    });

    it('online com ação desta rota ainda na fila: resposta e início vão para a fila atrás dela, sem chamar a API', async () => {
        const qc = new QueryClient();
        trackPendingRouteAction(qc, 'fila-1', { kind: 'FORM_ANSWER', routingId: 'r-1' });
        try {
            await enviar();
            expect(mockCreateAnswer).not.toHaveBeenCalled();
            expect(mockStart).not.toHaveBeenCalled();
            expect(mockQueue.mock.calls).toEqual([[FORM_ANSWER], [ROUTING_START]]);
        } finally {
            settleRouteAction(qc, 'fila-1');
            qc.clear();
        }
    });

    it('online, a resposta grava e o início cai por rede: só o início vai para a fila', async () => {
        mockStart.mockImplementation(() => startOptions.onError(ERRO_DE_REDE));

        await enviar();
        await act(async () => {});

        expect(mockCreateAnswer).toHaveBeenCalled();
        expect(mockQueue.mock.calls).toEqual([[ROUTING_START]]);
        expect(mockShowToast).not.toHaveBeenCalled();
        expect(mockBack).toHaveBeenCalled();
    });
});

describe('PreRotaFormulario: formulário pendente que não está no aparelho', () => {
    it('sem rede: avisa "Disponível só com internet." e não oferece iniciar a rota', () => {
        onlineManager.setOnline(false);
        mockFormGroup = null;
        const tree = render();
        const texto = JSON.stringify(tree.toJSON());

        expect(texto).toContain('Disponível só com internet.');
        expect(texto).not.toContain('já foi respondido');
        expect(mockButtons['Iniciar rota']).toBeUndefined();
        expect(mockButtons['Enviar e iniciar rota']).toBeUndefined();
    });

    it('sem rede com o formulário no aparelho (pré-carga): o formulário aparece', () => {
        onlineManager.setOnline(false);
        render();
        expect(mockButtons['Enviar e iniciar rota']).toBeDefined();
    });

    it('a rede volta com a tela aberta: sai do aviso', () => {
        onlineManager.setOnline(false);
        mockFormGroup = null;
        const tree = render();
        expect(JSON.stringify(tree.toJSON())).toContain('Disponível só com internet.');

        mockFormGroup = FORM_GROUP;
        act(() => onlineManager.setOnline(true));
        expect(JSON.stringify(tree.toJSON())).not.toContain('Disponível só com internet.');
        expect(mockButtons['Enviar e iniciar rota']).toBeDefined();
    });

    it('com rede: o comportamento de hoje (mensagem de já respondido e "Iniciar rota")', () => {
        mockFormGroup = null;
        const tree = render();
        expect(JSON.stringify(tree.toJSON())).toContain('já foi respondido');
        expect(mockButtons['Iniciar rota']).toBeDefined();
    });
});
