/**
 * Login pela digital com o token: o sistema só entrega o segredo da conta depois da biometria, e o app renova a
 * sessão com ele no `/auth/refresh-token`. A senha não é guardada. Conta antiga com a senha guardada entra uma última
 * vez por ela e troca pelo segredo.
 */
import React from 'react';

import TestRenderer, { act } from 'react-test-renderer';

import type { UserCredentials } from '@/services/userAuthInfo/UserAuthInfoType';

const mockAuthenticate = jest.fn();
jest.mock('expo-local-authentication', () => ({
    hasHardwareAsync: jest.fn().mockResolvedValue(true),
    isEnrolledAsync: jest.fn().mockResolvedValue(true),
    authenticateAsync: (...args: unknown[]) => mockAuthenticate(...args),
}));

const mockGetSecure = jest.fn();
const mockSetSecure = jest.fn();
const mockDeleteSecure = jest.fn();
let mockCanUse = true;
jest.mock('expo-secure-store', () => ({
    getItemAsync: (...a: unknown[]) => mockGetSecure(...a),
    setItemAsync: (...a: unknown[]) => mockSetSecure(...a),
    deleteItemAsync: (...a: unknown[]) => mockDeleteSecure(...a),
    canUseBiometricAuthentication: () => mockCanUse,
}));
jest.mock('expo-crypto', () => ({
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: jest.fn().mockResolvedValue('abcdef0123456789abcdef'),
}));

jest.mock('@/routes/routesService', () => ({ goFirstAccessPasswordScreen: jest.fn() }));

let mockConta: UserCredentials;
const mockSaveUserCredentials = jest.fn().mockResolvedValue(undefined);
const mockSaveCredentials = jest.fn().mockResolvedValue(null);
jest.mock('@/services', () => ({
    useAuthCredentialsService: () => ({
        userCredentialsCurrent: mockConta,
        userCredentialsList: [mockConta],
        isLoading: false,
        saveUserCredentials: mockSaveUserCredentials,
        removeUserCredentials: jest.fn(),
        saveCredentials: mockSaveCredentials,
    }),
    useNotification: () => ({ deviceId: 'device-1' }),
    useTenantService: () => ({ tenantInfo: { tenantCode: 'transportadora-express' }, saveTenant: jest.fn() }),
}));

const mockRefresh = jest.fn();
jest.mock('@/domain/Auth/authService', () => ({
    authService: { refreshToken: (...a: unknown[]) => mockRefresh(...a) },
}));

const mockSignIn = jest.fn();
let signInOptions: { onSuccess: (data: unknown, userAuth: unknown) => Promise<void> };
jest.mock('@/domain/Auth/useCases/useAuthSignIn', () => ({
    useAuthSignIn: (options: typeof signInOptions) => {
        signInOptions = options;
        return { signIn: mockSignIn, isLoading: false };
    },
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useLoginController } = require('../_hooks/useLoginController');

let controller: { messageError?: string; isLoadingSignIn: boolean };
function Harness() {
    controller = useLoginController();
    return null;
}

async function abrirLogin(): Promise<TestRenderer.ReactTestRenderer> {
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(<Harness />);
    });
    return tree;
}

const KEY = 'BiometricToken.abcdef0123456789';
const COM_TOKEN: UserCredentials = { username: 'motorista@empresa.com', name: 'Motorista', alias: '', allowsBiometrics: true, hasBiometricToken: true };
const SESSAO = { accessToken: 'at', refreshToken: 'rt-novo', tenantId: 't1', expiration: '', expirationRefreshToken: '', scope: '', createdAt: '' };

beforeEach(() => {
    jest.clearAllMocks();
    mockCanUse = true;
    mockConta = COM_TOKEN;
    mockSetSecure.mockResolvedValue(undefined);
    mockDeleteSecure.mockResolvedValue(undefined);
});

describe('conta com o segredo da digital', () => {
    it('digital aceita: renova a sessão com o token guardado, sem senha e sem /auth/login', async () => {
        mockGetSecure.mockResolvedValue(JSON.stringify({ refreshToken: 'rt-guardado', tenantId: 't1' }));
        mockRefresh.mockResolvedValue(SESSAO);
        const tree = await abrirLogin();

        expect(mockGetSecure).toHaveBeenCalledWith(KEY, expect.objectContaining({ requireAuthentication: true }));
        expect(mockRefresh).toHaveBeenCalledWith('rt-guardado', 't1');
        expect(mockSaveCredentials).toHaveBeenCalledWith(SESSAO);
        expect(mockSaveUserCredentials).toHaveBeenCalledWith(expect.objectContaining({ username: COM_TOKEN.username, hasBiometricToken: true }));
        expect(mockSignIn).not.toHaveBeenCalled();
        expect(mockAuthenticate).not.toHaveBeenCalled();
        expect(mockDeleteSecure).not.toHaveBeenCalled();
        act(() => tree.unmount());
    });

    it('prompt cancelado: segue no formulário e o segredo fica', async () => {
        mockGetSecure.mockRejectedValue(new Error('User canceled the authentication'));
        const tree = await abrirLogin();

        expect(mockRefresh).not.toHaveBeenCalled();
        expect(mockDeleteSecure).not.toHaveBeenCalled();
        expect(mockSaveUserCredentials).not.toHaveBeenCalled();
        expect(controller.messageError).toBeUndefined();
        act(() => tree.unmount());
    });

    it('chave invalidada (digital nova no aparelho): apaga o segredo, marca a conta e pede a senha', async () => {
        mockGetSecure.mockResolvedValue(null);
        const tree = await abrirLogin();

        expect(mockRefresh).not.toHaveBeenCalled();
        expect(mockDeleteSecure).toHaveBeenCalledWith(KEY, expect.anything());
        expect(mockSaveUserCredentials).toHaveBeenCalledWith(expect.objectContaining({ hasBiometricToken: false }));
        expect(controller.messageError).toBe('Não foi possível entrar com a digital. Entre com a senha.');
        act(() => tree.unmount());
    });

    it('servidor recusa o token (revogado, sessão vencida): apaga o segredo e pede a senha', async () => {
        mockGetSecure.mockResolvedValue(JSON.stringify({ refreshToken: 'rt-guardado' }));
        mockRefresh.mockRejectedValue({ response: { status: 401 }, error: { message: 'invalid_grant' } });
        const tree = await abrirLogin();

        expect(mockSaveCredentials).not.toHaveBeenCalled();
        expect(mockDeleteSecure).toHaveBeenCalledWith(KEY, expect.anything());
        expect(mockSaveUserCredentials).toHaveBeenCalledWith(expect.objectContaining({ hasBiometricToken: false }));
        expect(controller.messageError).toBe('Não foi possível entrar com a digital. Entre com a senha.');
        act(() => tree.unmount());
    });

    it.each([
        ['sem rede', { error: { code: 'AU-000' } }],
        ['5xx', { response: { status: 503 }, error: { message: 'Service unavailable' } }],
    ])('%s no refresh: o segredo fica para a próxima e a mensagem fala da conexão', async (_label, erro) => {
        mockGetSecure.mockResolvedValue(JSON.stringify({ refreshToken: 'rt-guardado' }));
        mockRefresh.mockRejectedValue(erro);
        const tree = await abrirLogin();

        expect(mockDeleteSecure).not.toHaveBeenCalled();
        expect(mockSaveUserCredentials).not.toHaveBeenCalled();
        expect(controller.messageError).toMatch(/Verifique a conexão/);
        act(() => tree.unmount());
    });

    it('aparelho sem biometria forte: nem pede a digital', async () => {
        mockCanUse = false;
        const tree = await abrirLogin();
        expect(mockGetSecure).not.toHaveBeenCalled();
        act(() => tree.unmount());
    });
});

describe('conta antiga com a senha guardada (migração)', () => {
    it('entra uma última vez pela senha e o login grava o segredo da sessão nova, sem a senha', async () => {
        mockConta = { username: 'motorista@empresa.com', password: 'Senha123', name: 'Motorista', alias: '', allowsBiometrics: true };
        mockAuthenticate.mockResolvedValue({ success: true });
        const tree = await abrirLogin();

        expect(mockGetSecure).not.toHaveBeenCalled();
        expect(mockSignIn).toHaveBeenCalledWith({
            emailOrUsername: 'motorista@empresa.com',
            password: 'Senha123',
            tenantCode: 'transportadora-express',
        });

        await act(async () => {
            await signInOptions.onSuccess({ success: true, result: SESSAO }, { fullname: 'Motorista', nickname: '' });
        });

        expect(mockSetSecure).toHaveBeenCalledWith(
            KEY,
            JSON.stringify({ refreshToken: 'rt-novo', tenantId: 't1' }),
            expect.objectContaining({ requireAuthentication: true }),
        );
        const saved = mockSaveUserCredentials.mock.calls[0][0];
        expect(saved).toMatchObject({ username: 'motorista@empresa.com', allowsBiometrics: true, hasBiometricToken: true });
        expect(saved).not.toHaveProperty('password');
        act(() => tree.unmount());
    });
});

describe('login com senha digitada', () => {
    it('conta com a digital desligada: não grava segredo nem senha', async () => {
        mockConta = { username: 'motorista@empresa.com', name: 'Motorista', allowsBiometrics: false };
        const tree = await abrirLogin();
        await act(async () => {
            await signInOptions.onSuccess({ success: true, result: SESSAO }, { fullname: 'Motorista', nickname: '' });
        });
        expect(mockSetSecure).not.toHaveBeenCalled();
        expect(mockSaveUserCredentials.mock.calls[0][0]).not.toHaveProperty('password');
        act(() => tree.unmount());
    });
});
