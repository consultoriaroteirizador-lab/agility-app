/**
 * Login na camada HTTP: `useLoginController` → `useAuthSignIn` → `authService` → `authApi` → `apiIdentity` com os
 * interceptors reais. Só o adapter do axios é falso (`setupFakeApi(apiIdentity)`). O teste confere o que sai para o
 * servidor (`/auth/login`, `/auth/refresh-token`) e o que a tela faz com cada resposta, inclusive o formato de erro
 * que o `apiIdentity` rejeita de verdade.
 *
 * Os outros testes do login mockam `authService` e `useAuthSignIn`: um path ou um campo errado passava neles.
 * Continua falso o que o README de `test/` permite: o barrel `@/services` (contextos de sessão, tenant e push, que
 * arrastam módulos nativos), o cofre do aparelho e a biometria.
 */
import React from 'react';

import { act } from 'react-test-renderer';

import { apiIdentity } from '@/api';
import type { UserCredentials } from '@/services/userAuthInfo/UserAuthInfoType';
import { fail, networkError, ok, setupFakeApi } from '@test/http/fakeApi';
import { flush, renderWithProviders } from '@test/render';

jest.mock('expo-local-authentication', () => ({
    hasHardwareAsync: jest.fn().mockResolvedValue(true),
    isEnrolledAsync: jest.fn().mockResolvedValue(true),
    authenticateAsync: jest.fn(),
}));

const mockGetSecure = jest.fn();
const mockDeleteSecure = jest.fn();
jest.mock('expo-secure-store', () => ({
    getItemAsync: (...a: unknown[]) => mockGetSecure(...a),
    setItemAsync: jest.fn().mockResolvedValue(undefined),
    deleteItemAsync: (...a: unknown[]) => mockDeleteSecure(...a),
    canUseBiometricAuthentication: () => true,
}));
jest.mock('expo-crypto', () => ({
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: jest.fn().mockResolvedValue('abcdef0123456789abcdef'),
}));

const mockGoFirstAccess = jest.fn();
jest.mock('@/routes/routesService', () => ({ goFirstAccessPasswordScreen: () => mockGoFirstAccess() }));

let mockConta: UserCredentials | undefined;
const mockSaveUserCredentials = jest.fn().mockResolvedValue(undefined);
const mockSaveCredentials = jest.fn().mockResolvedValue(null);
const mockSaveTenant = jest.fn().mockResolvedValue(undefined);
const mockCredenciais = () => ({
    userCredentialsCurrent: mockConta,
    userCredentialsList: mockConta ? [mockConta] : [],
    isLoading: false,
    saveUserCredentials: mockSaveUserCredentials,
    removeUserCredentials: jest.fn(),
    saveCredentials: mockSaveCredentials,
});
jest.mock('@/services', () => ({
    useAuthCredentialsService: () => mockCredenciais(),
    useNotification: () => ({ deviceId: 'device-1' }),
    useTenantService: () => ({ tenantInfo: { tenantCode: 'transportadora-express' }, saveTenant: mockSaveTenant }),
}));
// O `useAuthSignIn` importa o hook pelo caminho do arquivo, não pelo barrel.
jest.mock('@/services/authCredentials/useAuthCredentialsService', () => ({
    useAuthCredentialsService: () => mockCredenciais(),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useLoginController } = require('../_hooks/useLoginController');

type Controller = {
    messageError?: string;
    handleSubmitForm: (form: { tenantCode: string; email: string; password: string }) => void;
};
let controller: Controller;
function Harness() {
    controller = useLoginController();
    return null;
}

const http = setupFakeApi(apiIdentity);

/** Resposta do `/auth/login` e do `/auth/refresh-token` no agility-services (formato do Keycloak). */
const TOKEN_API = { access_token: 'at-1', refresh_token: 'rt-1', expires_in: 300, refresh_expires_in: 0, tenant_id: 't1', scope: 'openid' };

const COM_TOKEN: UserCredentials = { username: 'motorista@empresa.com', name: 'Motorista', alias: '', allowsBiometrics: true, hasBiometricToken: true };
const KEY = 'BiometricToken.abcdef0123456789';

async function entrarComSenha() {
    await renderWithProviders(<Harness />);
    await flush();
    // `act` síncrono, como o toque no botão: o React renderiza antes da resposta chegar, e o `onSuccess` (que lê o
    // `tenantCode` do estado) chega à mutação pendente pelo `setOptions` do react-query. Fora do act, a resposta
    // falsa vencia o render e o `onSuccess` via o estado de antes do envio.
    act(() => {
        controller.handleSubmitForm({ tenantCode: 'transportadora-express', email: 'nova@empresa.com', password: 's3nha' });
    });
    await flush(5);
}

beforeEach(() => {
    jest.clearAllMocks();
    mockConta = undefined;
    mockDeleteSecure.mockResolvedValue(undefined);
});

describe('login com senha', () => {
    it('envia usuário, senha e empresa ao /auth/login e grava a sessão, a empresa e a conta', async () => {
        http.on('POST', '/auth/login', ok(TOKEN_API));
        await entrarComSenha();

        expect(http.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /auth/login']);
        expect(http.lastCall('POST', '/auth/login')?.body).toEqual({
            emailOrUsername: 'nova@empresa.com',
            password: 's3nha',
            tenantCode: 'transportadora-express',
        });
        expect(mockSaveCredentials).toHaveBeenCalledWith(
            expect.objectContaining({ accessToken: 'at-1', refreshToken: 'rt-1', tenantId: 't1' }),
        );
        expect(mockSaveTenant).toHaveBeenCalledWith({ tenantCode: 'transportadora-express' });
        // Conta nova: sem preferência de digital, o _layout pergunta (ver layoutBiometria.test.tsx).
        const conta = mockSaveUserCredentials.mock.calls[0][0] as UserCredentials;
        expect(conta.username).toBe('nova@empresa.com');
        expect(conta.allowsBiometrics).toBeUndefined();
        expect(conta).not.toHaveProperty('password');
        expect(controller.messageError).toBeUndefined();
    });

    it('senha errada: mostra a mensagem do servidor e não grava nada', async () => {
        http.on('POST', '/auth/login', fail(401, 'INVALID_CREDENTIALS', 'Usuário ou senha inválidos.'));
        await entrarComSenha();

        expect(controller.messageError).toBe('Usuário ou senha inválidos.');
        expect(mockSaveCredentials).not.toHaveBeenCalled();
        expect(mockSaveUserCredentials).not.toHaveBeenCalled();
        expect(mockSaveTenant).not.toHaveBeenCalled();
    });

    it('senha provisória certa (PASSWORD_CHANGE_REQUIRED): abre "Defina sua nova senha" com o setupToken', async () => {
        http.on('POST', '/auth/login', fail(403, 'PASSWORD_CHANGE_REQUIRED', 'Troque a senha.', { setupToken: 'st-1' }));
        await entrarComSenha();

        expect(mockGoFirstAccess).toHaveBeenCalledTimes(1);
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { getPendingFirstAccess } = require('@/domain/Auth/firstAccess');
        expect(getPendingFirstAccess()).toEqual({ setupToken: 'st-1', emailOrUsername: 'nova@empresa.com', tenantCode: 'transportadora-express' });
        expect(controller.messageError).toBeUndefined();
    });

    it('cadastro com pendência (ACCOUNT_NOT_FULLY_SET_UP): manda falar com a empresa', async () => {
        http.on('POST', '/auth/login', fail(403, 'ACCOUNT_NOT_FULLY_SET_UP', 'Verifique seu e-mail.'));
        await entrarComSenha();

        expect(controller.messageError).toBe('Seu cadastro tem uma pendência. Fale com a empresa para liberar o seu acesso.');
        expect(mockGoFirstAccess).not.toHaveBeenCalled();
    });

    it('sem rede: mostra erro e não grava sessão', async () => {
        http.on('POST', '/auth/login', networkError());
        await entrarComSenha();

        expect(controller.messageError).toEqual(expect.any(String));
        expect(mockSaveCredentials).not.toHaveBeenCalled();
    });
});

describe('login pela digital (segredo guardado)', () => {
    beforeEach(() => {
        mockConta = COM_TOKEN;
        mockGetSecure.mockResolvedValue(JSON.stringify({ refreshToken: 'rt-guardado', tenantId: 't1' }));
    });

    it('renova a sessão no /auth/refresh-token com o token e a empresa, sem passar pelo /auth/login', async () => {
        http.on('POST', '/auth/refresh-token', ok(TOKEN_API));
        await renderWithProviders(<Harness />);
        await flush(5);

        expect(http.calls.map((c) => `${c.method} ${c.path}`)).toEqual(['POST /auth/refresh-token']);
        expect(http.lastCall('POST', '/auth/refresh-token')?.body).toEqual({ refresh_token: 'rt-guardado', companyId: 't1' });
        expect(mockSaveCredentials).toHaveBeenCalledWith(expect.objectContaining({ accessToken: 'at-1', tenantId: 't1' }));
        expect(mockSaveUserCredentials).toHaveBeenCalledWith(COM_TOKEN);
        expect(mockDeleteSecure).not.toHaveBeenCalled();
    });

    it('servidor recusa o token (401): apaga o segredo e pede a senha', async () => {
        http.on('POST', '/auth/refresh-token', fail(401, 'INVALID_GRANT', 'Token is not active'));
        await renderWithProviders(<Harness />);
        await flush(5);

        expect(mockSaveCredentials).not.toHaveBeenCalled();
        expect(mockDeleteSecure).toHaveBeenCalledWith(KEY, expect.anything());
        expect(mockSaveUserCredentials).toHaveBeenCalledWith(expect.objectContaining({ hasBiometricToken: false }));
        expect(controller.messageError).toBe('Não foi possível entrar com a digital. Entre com a senha.');
    });

    it('sem rede: o segredo fica para a próxima e a tela pede para tentar de novo', async () => {
        http.on('POST', '/auth/refresh-token', networkError());
        await renderWithProviders(<Harness />);
        await flush(5);

        expect(mockDeleteSecure).not.toHaveBeenCalled();
        expect(mockSaveUserCredentials).not.toHaveBeenCalled();
        expect(controller.messageError).toBe('Não foi possível entrar com a digital agora. Verifique a conexão e tente de novo.');
    });

    it('erro 5xx do servidor também não apaga o segredo', async () => {
        http.on('POST', '/auth/refresh-token', fail(503, 'UNAVAILABLE', 'Serviço indisponível'));
        await renderWithProviders(<Harness />);
        await flush(5);

        expect(mockDeleteSecure).not.toHaveBeenCalled();
        expect(controller.messageError).toBe('Não foi possível entrar com a digital agora. Verifique a conexão e tente de novo.');
    });
});
