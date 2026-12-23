import type { QuestionResponse } from '@/domain/agility/form-group/dto/form-group.response'
import { isQuestionRequired } from '@/domain/agility/form-group/formRequired'

/** Rótulo da pergunta, com asterisco quando é obrigatória. */
export function questionLabel(question: Pick<QuestionResponse, 'text' | 'required'>): string {
  return isQuestionRequired(question) ? `${question.text} *` : question.text
}
