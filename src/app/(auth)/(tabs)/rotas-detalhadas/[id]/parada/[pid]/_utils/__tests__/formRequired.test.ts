import { canProceedForm, isQuestionRequired, questionLabel } from '../formRequired'

const q = (id: string, required?: boolean) => ({ id, formId: 'f', text: `Pergunta ${id}`, responseType: 'TEXT', options: null, required }) as any
const grupos = (...questions: any[]) => [{ id: 'g', name: 'G', forms: [{ id: 'f', formGroupId: 'g', title: 'F', questions }] }] as any

describe('formRequired (item 15)', () => {
    it('sem o campo (backend antigo), a pergunta é obrigatória', () => {
        expect(isQuestionRequired(q('a'))).toBe(true)
        expect(isQuestionRequired(q('a', true))).toBe(true)
        expect(isQuestionRequired(q('a', false))).toBe(false)
    })

    it('rótulo: asterisco só na obrigatória', () => {
        expect(questionLabel(q('a'))).toBe('Pergunta a *')
        expect(questionLabel(q('a', false))).toBe('Pergunta a')
    })

    it('opcional vazia libera; obrigatória vazia trava', () => {
        expect(canProceedForm(grupos(q('a', false)), {})).toBe(true)
        expect(canProceedForm(grupos(q('a', true), q('b', false)), { a: 'ok' })).toBe(true)
        expect(canProceedForm(grupos(q('a', true)), {})).toBe(false)
        expect(canProceedForm(grupos(q('a')), {})).toBe(false)
    })

    it('vazio é "", só espaços, [] ou lista só com vazios', () => {
        for (const v of ['', '   ', [], ['', ' ']]) {
            expect(canProceedForm(grupos(q('a', true)), { a: v as any })).toBe(false)
        }
        expect(canProceedForm(grupos(q('a', true)), { a: ['x'] })).toBe(true)
    })
})
