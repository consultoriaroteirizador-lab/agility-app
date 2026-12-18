/**
 * Formulário pré-rota (F2 item 14): o motorista responde o grupo marcado "pré-rota" antes
 * de iniciar a rota, ou a central libera. O backend é a fonte: `GET /routings/:id` traz
 * `preRouteForm` e o start recusa com 409 `PRE_ROUTE_FORM_REQUIRED` enquanto está pendente.
 */
import type { FormGroupResponse } from '@/domain/agility/form-group/dto/form-group.response'
import type { PreRouteFormInfo } from '@/domain/agility/routing/dto/response/routing.response'

type Answer = string | string[] | undefined

export type InicioRota = 'OUTRA_EM_ANDAMENTO' | 'PRE_ROTA' | 'INICIAR'

/** O motorista já tem OUTRA rota em andamento: o "Iniciar Rota" desta fica desabilitado. */
export function temOutraEmAndamento(routeId: string, routings: { id: string; status: string }[]): boolean {
  return routings.some((r) => r.id !== routeId && r.status === 'IN_PROGRESS')
}

/** O que o "Iniciar Rota" faz: barra a segunda rota em andamento, abre o pré-rota pendente ou inicia. */
export function decidirInicio(args: {
  routeId: string
  routings: { id: string; status: string }[]
  preRouteForm: PreRouteFormInfo | null | undefined
}): InicioRota {
  if (temOutraEmAndamento(args.routeId, args.routings)) return 'OUTRA_EM_ANDAMENTO'
  if (args.preRouteForm?.status === 'PENDING') return 'PRE_ROTA'
  return 'INICIAR'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** O 409 do start com o pré-rota pendente. Procura o `code` no corpo, com ou sem envelope. */
export function isPreRouteFormRequiredError(error: unknown): boolean {
  const data = isRecord(error) && isRecord(error.response) ? error.response.data : undefined
  const candidates = [data, isRecord(data) ? data.error : undefined, isRecord(data) ? data.message : undefined]
  return candidates.some((c) => isRecord(c) && c.code === 'PRE_ROUTE_FORM_REQUIRED')
}

export function preRotaHref(routeId: string) {
  return { pathname: '/rotas-detalhadas/[id]/pre-rota' as const, params: { id: routeId } }
}

function hasValue(answer: Answer): boolean {
  if (Array.isArray(answer)) return answer.length > 0
  return typeof answer === 'string' && answer !== ''
}

/** `formAnswers` do `POST /form-group-answers`: só as respostas não vazias, e só os formulários com alguma. */
export function buildRoutingFormAnswers(group: FormGroupResponse, answers: Record<string, Answer>) {
  return group.forms
    .map((form) => ({
      formId: form.id,
      answers: form.questions
        .filter((q) => hasValue(answers[q.id]))
        .map((q) => ({ questionId: q.id, value: answers[q.id] as string | string[] })),
    }))
    .filter((fa) => fa.answers.length > 0)
}
