import type { FormGroupResponse, QuestionResponse } from '@/domain/agility/form-group/dto/form-group.response'

type Answer = string | string[] | undefined

/** Item 15. Sem o campo (backend antigo), a pergunta é obrigatória, que era o comportamento de antes. */
export function isQuestionRequired(question: Pick<QuestionResponse, 'required'>): boolean {
  return question.required !== false
}

/** Rótulo da pergunta, com asterisco quando é obrigatória. */
export function questionLabel(question: Pick<QuestionResponse, 'text' | 'required'>): string {
  return isQuestionRequired(question) ? `${question.text} *` : question.text
}

/** Resposta não vazia, pela mesma régua do backend: texto com algo além de espaços, ou lista com um item assim. */
function hasValue(answer: Answer): boolean {
  if (Array.isArray(answer)) return answer.some((a) => a.trim() !== '')
  return typeof answer === 'string' && answer.trim() !== ''
}

/** "Avançar" libera quando toda pergunta obrigatória de todos os grupos tem resposta. */
export function canProceedForm(formGroups: FormGroupResponse[], answers: Record<string, Answer>): boolean {
  return formGroups.every((fg) =>
    fg.forms.every((form) => form.questions.every((q) => !isQuestionRequired(q) || hasValue(answers[q.id]))),
  )
}
