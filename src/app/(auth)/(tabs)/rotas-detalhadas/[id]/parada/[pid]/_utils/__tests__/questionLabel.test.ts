import { questionLabel } from '../questionLabel'

const q = (id: string, required?: boolean) => ({ id, formId: 'f', text: `Pergunta ${id}`, responseType: 'TEXT', options: null, required }) as any

describe('questionLabel (item 15)', () => {
    it('rótulo: asterisco só na obrigatória', () => {
        expect(questionLabel(q('a'))).toBe('Pergunta a *')
        expect(questionLabel(q('a', true))).toBe('Pergunta a *')
        expect(questionLabel(q('a', false))).toBe('Pergunta a')
    })
})
