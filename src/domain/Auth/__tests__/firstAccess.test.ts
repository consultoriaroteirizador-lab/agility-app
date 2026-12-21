import {
    clearPendingFirstAccess,
    firstAccessFromLoginError,
    getPendingFirstAccess,
    loginErrorMessage,
    setPendingFirstAccess,
} from '../firstAccess';

/**
 * Primeiro acesso: o /auth/login responde 403 com `error.code`
 * PASSWORD_CHANGE_REQUIRED e `error.setupToken` quando a senha provisória está certa
 * e falta só trocar a senha. O `baseResponseAdapter` espalha `error.*` do back, e
 * o token chega em `error.setupToken`.
 */
describe('firstAccess', () => {
    afterEach(() => clearPendingFirstAccess());

    const request = { emailOrUsername: '123.456.789-01', password: 'Provisoria1', tenantCode: 'empresa' };

    it('reconhece o 403 PASSWORD_CHANGE_REQUIRED e guarda token, usuário e empresa (sem a senha)', () => {
        const pending = firstAccessFromLoginError(
            { success: false, error: { code: 'PASSWORD_CHANGE_REQUIRED', message: 'x', setupToken: 'a'.repeat(64) } } as any,
            request,
        );

        expect(pending).toEqual({ setupToken: 'a'.repeat(64), emailOrUsername: '123.456.789-01', tenantCode: 'empresa' });
        expect(JSON.stringify(pending)).not.toContain('Provisoria1');
    });

    it.each([
        ['outro código', { code: 'ACCOUNT_NOT_FULLY_SET_UP', message: 'x' }],
        ['código certo sem token', { code: 'PASSWORD_CHANGE_REQUIRED', message: 'x' }],
        ['401 comum', { code: 'UNAUTHORIZED', message: 'Credenciais inválidas' }],
    ])('ignora %s', (_caso, error) => {
        expect(firstAccessFromLoginError({ success: false, error } as any, request)).toBeNull();
    });

    it('sem a requisição do login (usuário desconhecido) não abre o fluxo', () => {
        expect(
            firstAccessFromLoginError(
                { success: false, error: { code: 'PASSWORD_CHANGE_REQUIRED', message: 'x', setupToken: 't' } } as any,
                null,
            ),
        ).toBeNull();
    });

    it('guarda o pendente só em memória e limpa', () => {
        setPendingFirstAccess({ setupToken: 't', emailOrUsername: 'u', tenantCode: 'e' });
        expect(getPendingFirstAccess()?.setupToken).toBe('t');
        clearPendingFirstAccess();
        expect(getPendingFirstAccess()).toBeNull();
    });

    describe('loginErrorMessage', () => {
        it('ACCOUNT_NOT_FULLY_SET_UP não manda mais "verificar o e-mail"', () => {
            const msg = loginErrorMessage({
                success: false,
                error: {
                    code: 'ACCOUNT_NOT_FULLY_SET_UP',
                    message: 'Conta não está totalmente configurada. Verifique seu e-mail para concluir o cadastro.',
                },
            } as any);
            expect(msg).not.toMatch(/e-mail/i);
            expect(msg).toMatch(/empresa/i);
        });

        it('demais erros mantêm a mensagem do back', () => {
            expect(loginErrorMessage({ success: false, error: { code: 'X', message: 'Credenciais inválidas' } } as any)).toBe(
                'Credenciais inválidas',
            );
        });

        it('sem mensagem cai no texto genérico', () => {
            expect(loginErrorMessage({ success: false } as any)).toBe('Houve um erro no seu processamento');
        });
    });
});
