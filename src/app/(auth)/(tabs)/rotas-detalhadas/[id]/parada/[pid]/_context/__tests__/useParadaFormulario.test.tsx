/**
 * `submitFormAnswers` lê `service.formGroupIds` no guard. Sem React Compiler neste arquivo (`'use no memo'`), o
 * `useCallback` é manual: se os `formGroupIds` não estão nas dependências, trocar só eles (refetch do serviço, mesmo
 * id) deixa o callback velho no ar, e o guard decide com o valor antigo.
 */
import React from 'react';

import { QueryClient } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { useParadaFormulario } from '../useParadaFormulario';

// A busca dos form groups fica pendente: assim `formState.formGroups` não muda e só os `formGroupIds` trocam.
jest.mock('@/domain/agility/form-group/formGroupService', () => ({
    formGroupService: { findOne: jest.fn(() => new Promise(() => {})) },
}));
// Retorno ESTÁVEL entre renders, de propósito. O hook real (`useCreateFormGroupAnswer`) devolve um objeto novo a cada
// render, e essa dependência recria o `submitFormAnswers` toda vez: é só isso que hoje esconde a defasagem no app.
// Com as outras dependências estáveis, o teste mede só o que o `useCallback` declara.
const mockMutacaoEstavel = { createFormGroupAnswer: jest.fn() };
jest.mock('@/domain/agility/form-group-answer/useCase/useCreateFormGroupAnswer', () => ({
    useCreateFormGroupAnswer: () => mockMutacaoEstavel,
}));
jest.mock('@/services/offline/runOrQueue', () => ({ runOrQueue: jest.fn() }));

type Formulario = ReturnType<typeof useParadaFormulario>;
type Servico = Parameters<typeof useParadaFormulario>[0]['service'];

const queueRouteActionEstavel = jest.fn();
let form: Formulario;
function Probe({ service, queryClient }: { service: Servico; queryClient: QueryClient }) {
    form = useParadaFormulario({ service, rotaId: 'r1', queryClient, queueRouteAction: queueRouteActionEstavel as never });
    return null;
}

describe('useParadaFormulario: submitFormAnswers com os formGroupIds atuais', () => {
    let client: QueryClient;
    let tree: TestRenderer.ReactTestRenderer | undefined;

    beforeEach(() => {
        client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    });
    afterEach(() => {
        if (tree) act(() => tree!.unmount());
        tree = undefined;
        client.clear();
    });

    it('trocar só os formGroupIds (mesmo serviço) faz o envio usar o valor novo', async () => {
        const semFormulario = { id: 's1' } as Servico;
        await act(async () => {
            tree = TestRenderer.create(<Probe service={semFormulario} queryClient={client} />);
        });

        const comFormulario = { id: 's1', formGroupIds: ['fg1'] } as Servico;
        await act(async () => {
            tree!.update(<Probe service={comFormulario} queryClient={client} />);
        });
        expect(form.hasFormGroups).toBe(true);

        // Com o callback velho, o guard ainda vê o serviço sem `formGroupIds` e sai sem concluir o formulário.
        await act(async () => {
            await form.submitFormAnswers();
        });
        expect(form.formState.formCompleted).toBe(true);
    });
});
