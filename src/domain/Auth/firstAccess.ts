import { BaseResponse } from '@/api/baseResponse';

import { AuthRequest } from './authType';

/**
 * Primeiro acesso: motorista criado com "Exigir troca no primeiro login".
 *
 * Com a senha provisória certa, o /auth/login responde 403 com `error.code`
 * PASSWORD_CHANGE_REQUIRED e `error.setupToken` (10 min, uso único). A tela pública
 * "Defina sua nova senha" troca a senha por POST /auth/first-access/password e
 * depois faz o login normal com a senha nova.
 */
export const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED';
export const FIRST_ACCESS_TOKEN_INVALID = 'FIRST_ACCESS_TOKEN_INVALID';

export type FirstAccessPending = {
    setupToken: string;
    emailOrUsername: string;
    tenantCode?: string;
};

/**
 * O pendente fica SÓ em memória: nada em storage nem em parâmetro de rota (no web
 * o expo-router põe o parâmetro na URL). Se o app recarregar, o motorista entra de
 * novo com a senha provisória e ganha outro token.
 */
let pending: FirstAccessPending | null = null;

export function setPendingFirstAccess(value: FirstAccessPending) {
    pending = value;
}

export function getPendingFirstAccess(): FirstAccessPending | null {
    return pending;
}

export function clearPendingFirstAccess() {
    pending = null;
}

/** Pendente de primeiro acesso a partir do erro do login, ou null. Nunca guarda a senha. */
export function firstAccessFromLoginError(
    error: BaseResponse<unknown>,
    request: AuthRequest | null,
): FirstAccessPending | null {
    const detail = error?.error as { code?: string; setupToken?: unknown } | undefined;
    if (detail?.code !== PASSWORD_CHANGE_REQUIRED) return null;
    if (typeof detail.setupToken !== 'string' || !detail.setupToken) return null;
    if (!request?.emailOrUsername) return null;
    return {
        setupToken: detail.setupToken,
        emailOrUsername: request.emailOrUsername,
        tenantCode: request.tenantCode,
    };
}

/**
 * Texto do erro de login. O 403 ACCOUNT_NOT_FULLY_SET_UP (pendência no cadastro que
 * não é a troca de senha) vinha com "Verifique seu e-mail", mas o motorista nem
 * sempre tem e-mail e quem resolve é a empresa.
 */
export function loginErrorMessage(error: BaseResponse<unknown>): string {
    if (error?.error?.code === 'ACCOUNT_NOT_FULLY_SET_UP') {
        return 'Seu cadastro tem uma pendência. Fale com a empresa para liberar o seu acesso.';
    }
    return error?.error?.message ?? 'Houve um erro no seu processamento';
}
