import React, { useCallback, useMemo, useRef, useState } from 'react'

import { useRouter } from 'expo-router'

import { erroDeRede, mensagemDaApi } from '@/api/apiErrorMessage'
import { ActivityIndicator, Box, Button, ScreenBase, Text } from '@/components'
import { ButtonBack } from '@/components/Button/ButtonBack'
import { canProceedForm } from '@/domain/agility/form-group/formRequired'
import { useFindFormGroup } from '@/domain/agility/form-group/useCase/useFindFormGroup'
import { FormEntityType } from '@/domain/agility/form-group-answer/dto/create-form-group-answer.request'
import { useCreateFormGroupAnswer } from '@/domain/agility/form-group-answer/useCase/useCreateFormGroupAnswer'
import { useFindOneRouting } from '@/domain/agility/routing/useCase/useFindOneRouting'
import { useStartRouting } from '@/domain/agility/routing/useCase/useStartRouting'
import { useIsOnline } from '@/services/network/useIsOnline'
import { runOrQueue, SO_COM_INTERNET, vaiParaAFila } from '@/services/offline/runOrQueue'
import { useQueueRouteAction } from '@/services/offline/useQueueRouteAction'
import { useToastService } from '@/services/Toast/useToast'
import { measure } from '@/theme'

import { buildRoutingFormAnswers } from '../_utils/preRota'
import { DynamicQuestionInput } from '../parada/[pid]/_components/shared/DynamicQuestionInput'

/**
 * Formulário pré-rota (F2 item 14): o motorista responde o grupo antes de iniciar a rota.
 * Enviar grava a resposta com `entityType ROUTING` e inicia a rota em seguida; o backend
 * confere a resposta no start. Liberada pela central no meio do caminho, só inicia.
 */
export function PreRotaFormulario({ routeId }: { routeId: string }) {
  const router = useRouter()
  const { showToast } = useToastService()
  const { routing, isLoading: loadingRouting } = useFindOneRouting(routeId)
  const preRouteForm = routing?.preRouteForm ?? null
  const pendente = preRouteForm?.status === 'PENDING'
  const { formGroup, isLoading: loadingGroup } = useFindFormGroup(pendente ? preRouteForm?.formGroupId : null)
  const { createFormGroupAnswer } = useCreateFormGroupAnswer()
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({})
  const [submitting, setSubmitting] = useState(false)
  const queueRouteAction = useQueueRouteAction()
  const online = useIsOnline()
  // A hora do toque em iniciar: se a chamada cair por rede (até 60 s depois), é a hora do fato na fila.
  const toqueInicio = useRef<string | undefined>(undefined)

  // Sem rede (ou o início caiu por rede): o início vai para a fila e a tela volta como em sucesso.
  const enfileirarInicio = useCallback(async () => {
    try {
      await queueRouteAction({ kind: 'ROUTING_START', routingId: routeId, payload: {}, occurredAt: toqueInicio.current })
    } catch (error) {
      showToast({ message: mensagemDaApi(error, 'Não foi possível iniciar a rota. Tente novamente.'), type: 'error' })
      return
    }
    router.back()
  }, [queueRouteAction, routeId, showToast, router])

  const { startRouting, isLoading: starting } = useStartRouting({
    onSuccess: () => router.back(),
    onError: (error) => {
      if (erroDeRede(error)) {
        void enfileirarInicio()
        return
      }
      showToast({ message: 'Não foi possível iniciar a rota. Tente novamente.', type: 'error' })
    },
  })

  const iniciar = useCallback(() => {
    toqueInicio.current = new Date().toISOString()
    if (vaiParaAFila(routeId)) {
      void enfileirarInicio()
      return
    }
    startRouting(routeId)
  }, [enfileirarInicio, startRouting, routeId])

  const setAnswer = useCallback((questionId: string, value: string | string[]) => {
    setAnswers((prev) => ({ ...prev, [questionId]: value }))
  }, [])

  const canProceed = useMemo(() => !!formGroup && canProceedForm([formGroup], answers), [formGroup, answers])

  const enviar = useCallback(async () => {
    if (!formGroup || !canProceed || submitting) return
    setSubmitting(true)
    const answer = {
      formGroupId: formGroup.id,
      respondedAt: new Date().toISOString(),
      entityType: FormEntityType.ROUTING,
      entityId: routeId,
      formAnswers: buildRoutingFormAnswers(formGroup, answers),
    }
    let resposta: Awaited<ReturnType<typeof runOrQueue>>
    try {
      // Sem rede (ou caiu por rede): a resposta vai para a fila (FORM_ANSWER da rota), com o mesmo id do POST
      // (clientActionId): o back reconhece a repetição se o POST gravou e só a resposta se perdeu.
      resposta = await runOrQueue(
        id => createFormGroupAnswer({ ...answer, clientActionId: id }),
        id => queueRouteAction({ id, kind: 'FORM_ANSWER', routingId: routeId, payload: { ...answer }, occurredAt: answer.respondedAt }),
        routeId,
      )
    } catch {
      showToast({ message: 'Erro ao enviar o formulário. Tente novamente.', type: 'error' })
      return
    } finally {
      setSubmitting(false)
    }
    // A resposta na fila: o início vai atrás dela, na mesma fila. Online o back recusaria o início com o
    // pré-rota ainda pendente. O toque é o mesmo ("Enviar e iniciar rota").
    if (resposta === 'queued') {
      toqueInicio.current = answer.respondedAt
      await enfileirarInicio()
      return
    }
    iniciar()
  }, [formGroup, canProceed, submitting, createFormGroupAnswer, routeId, answers, showToast, queueRouteAction, enfileirarInicio, iniciar])

  const titulo = (
    <Text preset="textTitleScreen" fontWeightPreset="bold" color="colorTextPrimary">
      Formulário pré-rota
    </Text>
  )

  if (loadingRouting || (pendente && loadingGroup)) {
    return (
      <ScreenBase buttonLeft={<ButtonBack onPress={router.back} />} title={titulo}>
        <ActivityIndicator />
      </ScreenBase>
    )
  }

  // Pendente, sem rede e o formulário não está no aparelho: não há o que responder, e iniciar sem ele seria recusado.
  if (pendente && !formGroup && !online) {
    return (
      <ScreenBase buttonLeft={<ButtonBack onPress={router.back} />} title={titulo}>
        <Box paddingTop="y24">
          <Text preset="text16" color="colorTextPrimary">
            {SO_COM_INTERNET}
          </Text>
        </Box>
      </ScreenBase>
    )
  }

  if (!pendente || !formGroup) {
    return (
      <ScreenBase buttonLeft={<ButtonBack onPress={router.back} />} title={titulo}>
        <Box paddingTop="y24">
          <Text preset="text16" color="colorTextPrimary" marginBottom="y16">
            O formulário pré-rota desta rota já foi respondido ou liberado pela central.
          </Text>
          <Button title="Iniciar rota" onPress={iniciar} width={measure.x330} disabled={starting} />
        </Box>
      </ScreenBase>
    )
  }

  return (
    <ScreenBase buttonLeft={<ButtonBack onPress={router.back} />} title={titulo}>
      <Box flex={1} backgroundColor="white">
        <Box scrollable pb="b32">
          <Box paddingTop="y24" paddingBottom="y4">
            <Text preset="text18" color="colorTextPrimary" fontWeightPreset="bold" marginBottom="y12">
              {formGroup.name}
            </Text>
            <Text preset="text14" color="gray600" marginBottom="y16">
              Responda antes de iniciar a rota.
            </Text>

            {formGroup.forms.map((form) => (
              <Box key={form.id} marginBottom="y16">
                {formGroup.forms.length > 1 && (
                  <Text preset="text16" color="gray600" fontWeightPreset="semibold" marginBottom="y12">
                    {form.title}
                  </Text>
                )}
                {form.questions.map((question) => (
                  <DynamicQuestionInput key={question.id} question={question} value={answers[question.id]} onChange={setAnswer} />
                ))}
              </Box>
            ))}

            <Box paddingBottom="y24">
              <Button
                title="Enviar e iniciar rota"
                onPress={enviar}
                width={measure.x330}
                disabled={!canProceed || submitting || starting}
              />
              {!canProceed && (
                <Text preset="text12" color="primary100" textAlign="center" marginTop="y8">
                  * Preencha as perguntas obrigatórias (*) para prosseguir
                </Text>
              )}
            </Box>
          </Box>
        </Box>
      </Box>
    </ScreenBase>
  )
}
