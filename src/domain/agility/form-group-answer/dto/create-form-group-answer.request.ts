export enum FormEntityType {
  SERVICE = 'SERVICE',
  COLLABORATOR = 'COLLABORATOR',
  DRIVER = 'DRIVER',
  ROUTING = 'ROUTING',
  SHIPPER = 'SHIPPER',
  CUSTOMER = 'CUSTOMER',
}

export interface QuestionAnswerPayload {
  questionId: string
  value: string | string[]
}

export interface FormAnswerPayload {
  formId: string
  answers: QuestionAnswerPayload[]
}

export interface CreateFormGroupAnswerRequest {
  formGroupId: string
  respondedAt: string
  entityType: FormEntityType
  entityId: string
  formAnswers: FormAnswerPayload[]
  /**
   * Id da ação no aparelho (uuid). Repetido com o mesmo formulário e entidade, o back devolve a resposta que já existe
   * em vez de criar outra. É o mesmo id do item da fila, se o envio cair por rede.
   */
  clientActionId?: string
}
