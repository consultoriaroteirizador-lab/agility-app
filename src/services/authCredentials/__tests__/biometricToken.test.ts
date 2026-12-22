/**
 * Segredo da digital: um item por conta no SecureStore, com `requireAuthentication`, guardando o refresh token da
 * sessão. A leitura distingue "não há segredo" (chave invalidada) de "o prompt falhou" (cancelou), porque só o
 * primeiro justifica apagar.
 */
import {
    biometricTokenKey,
    canUseBiometricToken,
    deleteBiometricToken,
    ensureBiometricToken,
    readBiometricToken,
    saveBiometricToken,
} from '../biometricToken';

const mockSet = jest.fn();
const mockGet = jest.fn();
const mockDelete = jest.fn();
const mockCanUse = jest.fn();
jest.mock('expo-secure-store', () => ({
    setItemAsync: (...a: unknown[]) => mockSet(...a),
    getItemAsync: (...a: unknown[]) => mockGet(...a),
    deleteItemAsync: (...a: unknown[]) => mockDelete(...a),
    canUseBiometricAuthentication: () => mockCanUse(),
}));

const mockDigest = jest.fn();
jest.mock('expo-crypto', () => ({
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: (...a: unknown[]) => mockDigest(...a),
}));

const HASH = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const KEY = 'BiometricToken.0123456789abcdef';

beforeEach(() => {
    jest.clearAllMocks();
    mockDigest.mockResolvedValue(HASH);
    mockSet.mockResolvedValue(undefined);
    mockDelete.mockResolvedValue(undefined);
    mockCanUse.mockReturnValue(true);
});

describe('chave por conta', () => {
    it('sha256 do usuário normalizado, 16 hex, sem o e-mail/CPF em claro', async () => {
        await expect(biometricTokenKey('  Ana@Empresa.com ')).resolves.toBe(KEY);
        expect(mockDigest).toHaveBeenCalledWith('SHA-256', 'ana@empresa.com');
    });
});

describe('saveBiometricToken', () => {
    it('grava num item único com requireAuthentication, prompt e keychain próprio', async () => {
        await saveBiometricToken('ana@empresa.com', { refreshToken: 'rt', tenantId: 't1' });
        expect(mockSet).toHaveBeenCalledWith(KEY, JSON.stringify({ refreshToken: 'rt', tenantId: 't1' }), {
            requireAuthentication: true,
            authenticationPrompt: expect.any(String),
            keychainService: 'agility-biometric-token',
        });
    });
});

describe('readBiometricToken', () => {
    it('digital aceita: devolve o segredo (lido com as mesmas opções da gravação)', async () => {
        mockGet.mockResolvedValue(JSON.stringify({ refreshToken: 'rt', tenantId: 't1' }));
        await expect(readBiometricToken('ana@empresa.com')).resolves.toEqual({
            status: 'ok',
            secret: { refreshToken: 'rt', tenantId: 't1' },
        });
        expect(mockGet).toHaveBeenCalledWith(KEY, expect.objectContaining({ requireAuthentication: true, keychainService: 'agility-biometric-token' }));
    });

    it('chave invalidada (o expo devolve null) ou conteúdo ilegível: missing', async () => {
        mockGet.mockResolvedValueOnce(null);
        await expect(readBiometricToken('ana@empresa.com')).resolves.toEqual({ status: 'missing' });
        mockGet.mockResolvedValueOnce('{quebrado');
        await expect(readBiometricToken('ana@empresa.com')).resolves.toEqual({ status: 'missing' });
        mockGet.mockResolvedValueOnce(JSON.stringify({ tenantId: 't1' }));
        await expect(readBiometricToken('ana@empresa.com')).resolves.toEqual({ status: 'missing' });
    });

    it('prompt cancelado (o expo rejeita): cancelled, sem lançar', async () => {
        mockGet.mockRejectedValue(new Error('Could not Authenticate the user: User canceled the authentication'));
        await expect(readBiometricToken('ana@empresa.com')).resolves.toEqual({ status: 'cancelled' });
    });
});

describe('deleteBiometricToken', () => {
    it('apaga pelo keychain próprio e engole erro', async () => {
        await deleteBiometricToken('ana@empresa.com');
        expect(mockDelete).toHaveBeenCalledWith(KEY, { keychainService: 'agility-biometric-token' });
        mockDelete.mockRejectedValueOnce(new Error('io'));
        await expect(deleteBiometricToken('ana@empresa.com')).resolves.toBeUndefined();
    });
});

describe('canUseBiometricToken', () => {
    it('segue o expo; erro do módulo vira false', () => {
        expect(canUseBiometricToken()).toBe(true);
        mockCanUse.mockReturnValueOnce(false);
        expect(canUseBiometricToken()).toBe(false);
        mockCanUse.mockImplementationOnce(() => {
            throw new Error('sem módulo');
        });
        expect(canUseBiometricToken()).toBe(false);
    });
});

describe('ensureBiometricToken', () => {
    const conta = { username: 'ana@empresa.com', allowsBiometrics: true as boolean | undefined };
    const sessao = { refreshToken: 'rt', tenantId: 't1' };

    it('digital ligada e sem segredo (conta antiga, chave invalidada): grava o token da sessão', async () => {
        await expect(ensureBiometricToken(conta, sessao)).resolves.toEqual({ ...conta, hasBiometricToken: true });
        expect(mockSet).toHaveBeenCalledTimes(1);
    });

    it('já tem o segredo: não grava de novo (no Android cada gravação pede a digital)', async () => {
        const comToken = { ...conta, hasBiometricToken: true };
        await expect(ensureBiometricToken(comToken, sessao)).resolves.toBe(comToken);
        expect(mockSet).not.toHaveBeenCalled();
    });

    it('digital desligada ou indecisa: não grava', async () => {
        await ensureBiometricToken({ ...conta, allowsBiometrics: false }, sessao);
        await ensureBiometricToken({ ...conta, allowsBiometrics: undefined }, sessao);
        expect(mockSet).not.toHaveBeenCalled();
    });

    it('gravação cancelada, sem biometria forte ou sessão sem refresh token: fica pendente (hasBiometricToken false)', async () => {
        mockSet.mockRejectedValueOnce(new Error('User canceled'));
        await expect(ensureBiometricToken(conta, sessao)).resolves.toEqual({ ...conta, hasBiometricToken: false });
        mockCanUse.mockReturnValueOnce(false);
        await expect(ensureBiometricToken(conta, sessao)).resolves.toEqual({ ...conta, hasBiometricToken: false });
        await expect(ensureBiometricToken(conta, { refreshToken: '' })).resolves.toEqual({ ...conta, hasBiometricToken: false });
        expect(mockSet).toHaveBeenCalledTimes(1);
    });
});
