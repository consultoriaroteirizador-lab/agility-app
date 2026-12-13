import React from 'react';

import TestRenderer, { act } from 'react-test-renderer';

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
jest.mock('@/domain/agility/form-group/useCase/useFindFormGroup', () => ({
    useFindFormGroup: () => ({
        formGroup: {
            id: 'fg-1',
            name: 'Saída',
            forms: [{ id: 'f-1', formGroupId: 'fg-1', title: 'A', questions: [{ id: 'q-1', formId: 'f-1', text: 'Pneus?', responseType: 'TEXT', options: null }] }],
        },
        isLoading: false,
    }),
}));
const mockCreateAnswer = jest.fn();
jest.mock('@/domain/agility/form-group-answer/useCase/useCreateFormGroupAnswer', () => ({
    useCreateFormGroupAnswer: () => ({ createFormGroupAnswer: mockCreateAnswer, isLoading: false }),
}));

const render = () => {
    act(() => {
        TestRenderer.create(<PreRotaFormulario routeId="r-1" />);
    });
};

beforeEach(() => {
    jest.clearAllMocks();
    mockButtons = {};
    mockInputs = {};
    mockRouting = { id: 'r-1', preRouteForm: { formGroupId: 'fg-1', formGroupName: 'Saída', status: 'PENDING' } };
    mockCreateAnswer.mockResolvedValue({});
});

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
