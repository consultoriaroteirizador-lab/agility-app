import { formNewPasswordSchema, NEW_PASSWORD_PATTERN, passwordChecks } from '../passwordRule';

/**
 * A regra da senha nova é a MESMA do backend (`NEW_PASSWORD_PATTERN` em
 * agility-services/src/auth/first-access-password.ts): 8 a 64 caracteres, com
 * maiúscula, minúscula e número. O zod e o checklist da tela (PasswordValidateUI)
 * leem daqui. Antes, o zod exigia símbolo `[\W_]`, o checklist só `[@$!%*?&#]` e o
 * backend nenhum símbolo.
 */
describe('regra da senha nova', () => {
    it('é a mesma regex do backend', () => {
        expect(NEW_PASSWORD_PATTERN.source).toBe('^(?=.*[a-z])(?=.*[A-Z])(?=.*\\d).{8,64}$');
    });

    it.each([
        ['NovaSenha1', true],
        ['Abcdefg1', true],
        [`Aa1${'x'.repeat(61)}`, true],
        [`Aa1${'x'.repeat(62)}`, false],
        ['Abcdef1', false],
        ['novasenha1', false],
        ['NOVASENHA1', false],
        ['NovaSenhaX', false],
        ['Nova-Senha1', true],
    ])('%s → %s (o checklist e a regex concordam)', (senha, valida) => {
        expect(NEW_PASSWORD_PATTERN.test(senha)).toBe(valida);
        const checks = passwordChecks(senha);
        expect(Object.values(checks).every(Boolean)).toBe(valida);
    });

    it('o checklist não pede símbolo', () => {
        expect(Object.keys(passwordChecks('x'))).toEqual(['length', 'hasLowercase', 'hasUppercase', 'hasNumber']);
    });

    it('formulário: senha válida e confirmação igual passam', () => {
        expect(
            formNewPasswordSchema.safeParse({ newPassword: 'NovaSenha1', newPasswordConfirmation: 'NovaSenha1' }).success,
        ).toBe(true);
    });

    it('formulário: confirmação diferente reprova no campo de confirmação', () => {
        const r = formNewPasswordSchema.safeParse({ newPassword: 'NovaSenha1', newPasswordConfirmation: 'NovaSenha2' });
        expect(r.success).toBe(false);
        expect(r.error?.issues[0].path).toEqual(['newPasswordConfirmation']);
    });

    it('formulário: senha fora da regra reprova', () => {
        expect(
            formNewPasswordSchema.safeParse({ newPassword: 'novasenha', newPasswordConfirmation: 'novasenha' }).success,
        ).toBe(false);
    });
});
