import { useCallback, useEffect, useState } from 'react';

import type { QueryClient } from '@tanstack/react-query';

import type { FormGroupResponse } from '@/domain/agility/form-group/dto/form-group.response';
import { formGroupService } from '@/domain/agility/form-group/formGroupService';
import { FormEntityType } from '@/domain/agility/form-group-answer/dto/create-form-group-answer.request';
import { useCreateFormGroupAnswer } from '@/domain/agility/form-group-answer/useCase/useCreateFormGroupAnswer';
import type { useFindOneService } from '@/domain/agility/service/useCase';
import { KEY_FORM_GROUPS } from '@/domain/queryKeys';
import { runOrQueue } from '@/services/offline/runOrQueue';
import type { useQueueRouteAction } from '@/services/offline/useQueueRouteAction';

import { fetchComCache } from './fetchComCache';
import type { FormState } from './paradaContext.types';

interface UseParadaFormularioParams {
  service: ReturnType<typeof useFindOneService>['service'];
  rotaId: string;
  queryClient: QueryClient;
  queueRouteAction: ReturnType<typeof useQueueRouteAction>;
}

/**
 * Formulário dinâmico da parada (form groups do serviço): busca, respostas e envio — online ou pela fila, com o
 * `clientActionId` no POST. `'use no memo'`: ver `useParadaServico`.
 */
export function useParadaFormulario({ service, rotaId, queryClient, queueRouteAction }: UseParadaFormularioParams) {
  'use no memo';
  // Hook para criar form group answers
  const createFormGroupAnswerMutation = useCreateFormGroupAnswer();

  // Estado do formulário dinâmico
  const [formState, setFormState] = useState<FormState>({
    formGroups: [],
    formAnswersMap: {},
    formCompleted: false,
    loading: false,
  });

  // Formulário dinâmico - se o service tem formGroups
  const hasFormGroups = !!(service?.formGroupIds && service.formGroupIds.length > 0);

  // Buscar form groups do service
  const fetchFormGroups = useCallback(async () => {
    const ids = service?.formGroupIds;
    if (!ids || ids.length === 0) return;

    setFormState(prev => ({ ...prev, loading: true }));
    try {
      const groups: FormGroupResponse[] = [];
      for (const id of ids) {
        const response = await fetchComCache(queryClient, [KEY_FORM_GROUPS, id], () => formGroupService.findOne(id));
        if (response.result) {
          groups.push(response.result);
        }
      }
      setFormState(prev => ({ ...prev, formGroups: groups, loading: false }));
    } catch (error) {
      console.error('Error fetching form groups:', error);
      setFormState(prev => ({ ...prev, loading: false }));
    }
  }, [service?.formGroupIds, queryClient]);

  // Atualizar resposta de uma pergunta
  const setFormAnswer = useCallback((questionId: string, value: string | string[]) => {
    setFormState(prev => ({
      ...prev,
      formAnswersMap: { ...prev.formAnswersMap, [questionId]: value },
    }));
  }, []);

  // Enviar respostas do formulário
  const submitFormAnswers = useCallback(async () => {
    if (!service?.id || !service?.formGroupIds) return;

    const formGroups = formState.formGroups;
    for (const fg of formGroups) {
      const formAnswers = fg.forms.map(form => ({
        formId: form.id,
        answers: form.questions
          .map(q => ({
            questionId: q.id,
            value: formState.formAnswersMap[q.id] ?? '',
          }))
          .filter(a => a.value !== '' && !(Array.isArray(a.value) && a.value.length === 0)),
      })).filter(fa => fa.answers.length > 0);

      if (formAnswers.length > 0) {
        const answer = {
          formGroupId: fg.id,
          respondedAt: new Date().toISOString(),
          entityType: FormEntityType.SERVICE,
          entityId: service.id,
          formAnswers,
        };
        // Sem rede (ou caiu por rede): a resposta vai para a fila com o mesmo corpo e o wizard segue. O id da ação
        // vai no POST (clientActionId) e é o id do item da fila: se o POST gravou e a resposta se perdeu, o back
        // reconhece a repetição em vez de criar uma segunda resposta.
        await runOrQueue(
          id => createFormGroupAnswerMutation.createFormGroupAnswer({ ...answer, clientActionId: id }),
          id => queueRouteAction({ id, kind: 'FORM_ANSWER', routingId: rotaId, serviceId: service.id, payload: { ...answer }, occurredAt: answer.respondedAt }),
          rotaId,
        );
      }
    }

    setFormState(prev => ({ ...prev, formCompleted: true }));
  }, [service?.id, service?.formGroupIds, formState.formGroups, formState.formAnswersMap, createFormGroupAnswerMutation, queueRouteAction, rotaId]);

  // Auto-fetch form groups quando service carregar com formGroupIds
  useEffect(() => {
    if (service?.formGroupIds && service.formGroupIds.length > 0 && formState.formGroups.length === 0 && !formState.loading) {
      fetchFormGroups();
    }
  }, [service?.formGroupIds]);

  /** A parte do `resetState` do provider que cabe a este hook. */
  const resetFormulario = useCallback(() => {
    setFormState({
      formGroups: [],
      formAnswersMap: {},
      formCompleted: false,
      loading: false,
    });
  }, []);

  return {
    formState,
    setFormState,
    hasFormGroups,
    fetchFormGroups,
    setFormAnswer,
    submitFormAnswers,
    resetFormulario,
  };
}
