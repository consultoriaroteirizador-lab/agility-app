import { codeLooksValid } from '../codeGate'
import { dammCheckDigit, isValidDamm } from '../damm'

describe('damm (mesmos vetores do backend)', () => {
    it('exemplo canônico: 572 -> 4', () => {
        expect(dammCheckDigit('572')).toBe('4')
        expect(isValidDamm('5724')).toBe(true)
        expect(isValidDamm('5723')).toBe(false)
    })

    it('recusa entrada que não é só dígitos', () => {
        expect(() => dammCheckDigit('12a')).toThrow()
        expect(isValidDamm('12a45')).toBe(false)
        expect(isValidDamm('')).toBe(false)
    })

    it('todo verificador de 4 dígitos valida e trocar um dígito invalida', () => {
        for (let n = 0; n < 10000; n += 37) {
            const base = String(n).padStart(4, '0')
            const code = base + dammCheckDigit(base)
            expect(isValidDamm(code)).toBe(true)
            for (let pos = 0; pos < code.length; pos++) {
                for (let d = 0; d <= 9; d++) {
                    if (String(d) === code[pos]) continue
                    expect(isValidDamm(code.slice(0, pos) + d + code.slice(pos + 1))).toBe(false)
                }
            }
        }
    })
})

describe('codeLooksValid', () => {
    it('4 dígitos é legado: vale sem conferência', () => {
        expect(codeLooksValid('1234')).toBe(true)
        expect(codeLooksValid('5723')).toBe(true)
    })

    it('5 dígitos confere o verificador', () => {
        // 5724 já é válido, então o verificador de '5724' é 0: '57240' passa (o exemplo do brief dizia false)
        expect(codeLooksValid('57240')).toBe(true)
        expect(codeLooksValid('57241')).toBe(false)
        expect(codeLooksValid('57244')).toBe(false)
        expect(codeLooksValid('12349')).toBe(isValidDamm('12349'))
        expect(codeLooksValid('0000' + dammCheckDigit('0000'))).toBe(true)
        const base = '9381'
        expect(codeLooksValid(base + dammCheckDigit(base))).toBe(true)
    })

    it('qualquer outro tamanho ou não-dígito é inválido (Damm sozinho aceitaria 3 e 6)', () => {
        expect(isValidDamm('5724')).toBe(true)
        expect(codeLooksValid('572')).toBe(false)
        expect(codeLooksValid('')).toBe(false)
        expect(codeLooksValid('123')).toBe(false)
        const six = '57240' + dammCheckDigit('57240')
        expect(isValidDamm(six)).toBe(true)
        expect(codeLooksValid(six)).toBe(false)
        expect(codeLooksValid('12a45')).toBe(false)
    })
})
