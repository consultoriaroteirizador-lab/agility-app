/**
 * Primeiro acesso: com o setupToken do 403 PASSWORD_CHANGE_REQUIRED, a tela troca a
 * senha e entra direto com a senha nova. A conta salva no aparelho (lista de contas
 * e biometria) não guarda senha: com a digital ligada, guarda o token da sessão nova.
 */
import React from 'react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { clearPendingFirstAccess, getPendingFirstAccess, setPendingFirstAccess } from '@/domain/Auth/firstAccess';

jest.mock('react-native-webview', () => ({ WebView: () => null }));
jest.mock('@react-native-async-storage/async-storage', () =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const mockGoLogin = jest.fn();
jest.mock('@/routes/routesService', () => ({ goLoginScreen: () => mockGoLogin() }));

const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));
jest.mock('@/services/modalError/useModalErrorService', () => ({ useModalErrorService: () => ({ openModal: jest.fn() }) }));

const mockSetSecureItem = jest.fn().mockResolvedValue(undefined);
jest.mock('expo-secure-store', () => ({
    setItemAsync: (...a: unknown[]) => mockSetSecureItem(...a),
    canUseBiometricAuthentication: () => true,
}));
jest.mock('expo-crypto', () => ({
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: jest.fn().mockResolvedValue('abcdef0123456789ffff'),
}));

const mockSaveUserCredentials = jest.fn().mockResolvedValue(undefined);
const mockSaveTenant = jest.fn().mockResolvedValue(undefined);
const SAVED = [{ username: '12345678901', password: 'Provisoria1', name: 'Gleyciane', alias: '', allowsBiometrics: true }];
jest.mock('@/services', () => ({
    useAuthCredentialsService: () => ({ userCredentialsList: SAVED, saveUserCredentials: mockSaveUserCredentials }),
    useTenantService: () => ({ saveTenant: mockSaveTenant }),
}));

const mockFirstAccess = jest.fn();
jest.mock('@/domain/Auth/authService', () => ({
    authService: { firstAccessPassword: (...a: unknown[]) => mockFirstAccess(...a) },
}));

// signIn de verdade passaria pelo AuthCredentialsProvider; aqui captura as opções.
const mockSignIn = jest.fn();
let signInOptions: any;
jest.mock('@/domain/Auth/useCases/useAuthSignIn', () => ({
    useAuthSignIn: (options: any) => {
        signInOptions = options;
        return { signIn: mockSignIn, isLoading: false };
    },
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useFirstAccessPasswordController } = require('../_hooks/useFirstAccessPasswordController');

let controller: ReturnType<typeof useFirstAccessPasswordController>;
function Harness() {
    controller = useFirstAccessPasswordController();
    return null;
}

let queryClient: QueryClient;
let tree: TestRenderer.ReactTestRenderer;

function render() {
    queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    act(() => {
        tree = TestRenderer.create(
            <QueryClientProvider client={queryClient}>
                <Harness />
            </QueryClientProvider>,
        );
    });
}

async function flush() {
    await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
    });
}

const PENDING = { setupToken: 'a'.repeat(64), emailOrUsername: '12345678901', tenantCode: 'transportadora-express' };

beforeEach(() => {
    jest.clearAllMocks();
    clearPendingFirstAccess();
});

afterEach(() => {
    act(() => tree?.unmount());
    queryClient?.clear();
});

it('sem pendente (recarregou a página, link direto): volta para o login', () => {
    render();
    expect(controller.hasPending).toBe(false);
    expect(mockGoLogin).toHaveBeenCalled();
});

it('troca a senha, entra com a senha NOVA e grava a conta sem senha, com o segredo da digital da sessão nova', async () => {
    setPendingFirstAccess(PENDING);
    mockFirstAccess.mockResolvedValue({ success: true, message: 'Senha definida com sucesso.' });
    render();

    act(() => controller.submit('NovaSenha1'));
    await flush();

    expect(mockFirstAccess).toHaveBeenCalledWith({ setupToken: PENDING.setupToken, newPassword: 'NovaSenha1' });
    expect(mockSignIn).toHaveBeenCalledWith({
        emailOrUsername: '12345678901',
        password: 'NovaSenha1',
        tenantCode: 'transportadora-express',
    });

    // O login com a senha nova deu certo.
    await act(async () => {
        await signInOptions.onSuccess(
            { success: true, result: { refreshToken: 'rt-novo', tenantId: 't1' } },
            { fullname: 'Gleyciane Souza', nickname: '' },
        );
    });

    expect(mockSaveTenant).toHaveBeenCalledWith({ tenantCode: 'transportadora-express' });
    expect(mockSetSecureItem).toHaveBeenCalledWith(
        'BiometricToken.abcdef0123456789',
        JSON.stringify({ refreshToken: 'rt-novo', tenantId: 't1' }),
        expect.objectContaining({ requireAuthentication: true }),
    );
    const saved = mockSaveUserCredentials.mock.calls[0][0];
    expect(saved).toMatchObject({ username: '12345678901', allowsBiometrics: true, hasBiometricToken: true });
    expect(saved).not.toHaveProperty('password');
    expect(getPendingFirstAccess()).toBeNull();
    expect(mockGoLogin).not.toHaveBeenCalled();
});

it('política recusa: mostra a regra e fica na tela com o mesmo token', async () => {
    setPendingFirstAccess(PENDING);
    mockFirstAccess.mockRejectedValue({
        success: false,
        error: { code: 'PASSWORD_REJECTED_BY_POLICY', message: 'A senha não pode ser igual ao seu usuário.' },
    });
    render();

    act(() => controller.submit('NovaSenha1'));
    await flush();

    expect(controller.errorMessage).toBe('A senha não pode ser igual ao seu usuário.');
    expect(mockSignIn).not.toHaveBeenCalled();
    expect(mockGoLogin).not.toHaveBeenCalled();
    expect(getPendingFirstAccess()).toEqual(PENDING);
});

it('token vencido: avisa e volta ao login para entrar de novo com a senha provisória', async () => {
    setPendingFirstAccess(PENDING);
    mockFirstAccess.mockRejectedValue({
        success: false,
        error: { code: 'FIRST_ACCESS_TOKEN_INVALID', message: 'O prazo para definir a senha acabou.' },
    });
    render();

    act(() => controller.submit('NovaSenha1'));
    await flush();

    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ message: 'O prazo para definir a senha acabou.' }));
    expect(mockGoLogin).toHaveBeenCalled();
    expect(getPendingFirstAccess()).toBeNull();
});

it.each([
    ['Credenciais inválidas'],
    ['Sem conexão com o servidor.'],
])('senha trocada mas o login automático falhou (%s): diz que a senha foi definida e volta ao login', async (msgDoBack) => {
    setPendingFirstAccess(PENDING);
    render();

    act(() => signInOptions.onError({ success: false, error: { message: msgDoBack } }));

    // A troca deu certo: a mensagem do back faria o motorista achar que ela falhou.
    expect(mockShowToast).toHaveBeenCalledWith(
        // Não é erro: a troca deu certo. Toast verde, não vermelho.
        expect.objectContaining({ message: 'Senha definida. Entre com a nova senha.', type: 'success' }),
    );
    expect(mockShowToast).not.toHaveBeenCalledWith(expect.objectContaining({ message: msgDoBack }));
    expect(mockGoLogin).toHaveBeenCalled();
    expect(getPendingFirstAccess()).toBeNull();
});
