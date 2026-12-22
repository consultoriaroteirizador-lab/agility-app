/**
 * Toggle da digital no menu: ligar grava o token da sessão como segredo (sem pedir a senha); desligar apaga o segredo.
 */
import React from 'react';

import TestRenderer, { act } from 'react-test-renderer';

const mockSetSecure = jest.fn();
const mockDeleteSecure = jest.fn();
let mockCanUse = true;
jest.mock('expo-secure-store', () => ({
    setItemAsync: (...a: unknown[]) => mockSetSecure(...a),
    deleteItemAsync: (...a: unknown[]) => mockDeleteSecure(...a),
    canUseBiometricAuthentication: () => mockCanUse,
}));
jest.mock('expo-crypto', () => ({
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: jest.fn().mockResolvedValue('abcdef0123456789abcdef'),
}));

let mockConta: Record<string, unknown>;
const mockSaveUserCredentials = jest.fn().mockResolvedValue(undefined);
jest.mock('@/services', () => ({
    useAuthCredentialsService: () => ({
        userCredentialsCurrent: mockConta,
        saveUserCredentials: mockSaveUserCredentials,
        authCredentials: { refreshToken: 'rt-sessao', tenantId: 't1' },
    }),
}));
const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useBiometricActivation } = require('../_hooks/useBiometricActivation');

let hook: { toggle: () => Promise<void>; isSaving: boolean };
function Harness() {
    hook = useBiometricActivation();
    return null;
}

async function tocar() {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(<Harness />);
    });
    await act(async () => {
        await hook.toggle();
    });
    act(() => tree.unmount());
}

beforeEach(() => {
    jest.clearAllMocks();
    mockCanUse = true;
    mockSetSecure.mockResolvedValue(undefined);
    mockDeleteSecure.mockResolvedValue(undefined);
});

it('ligar: grava o refresh token da sessão atual e marca a conta', async () => {
    mockConta = { username: 'ana@empresa.com', allowsBiometrics: false };
    await tocar();
    expect(mockSetSecure).toHaveBeenCalledWith(
        'BiometricToken.abcdef0123456789',
        JSON.stringify({ refreshToken: 'rt-sessao', tenantId: 't1' }),
        expect.objectContaining({ requireAuthentication: true }),
    );
    expect(mockSaveUserCredentials).toHaveBeenCalledWith(expect.objectContaining({ allowsBiometrics: true, hasBiometricToken: true }));
    expect(mockSaveUserCredentials.mock.calls[0][0]).not.toHaveProperty('password');
});

it('ligar com o prompt cancelado: não muda nada e avisa', async () => {
    mockConta = { username: 'ana@empresa.com', allowsBiometrics: false };
    mockSetSecure.mockRejectedValue(new Error('User canceled'));
    await tocar();
    expect(mockSaveUserCredentials).not.toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
});

it('ligar sem biometria forte no aparelho: não grava e avisa', async () => {
    mockConta = { username: 'ana@empresa.com', allowsBiometrics: false };
    mockCanUse = false;
    await tocar();
    expect(mockSetSecure).not.toHaveBeenCalled();
    expect(mockSaveUserCredentials).not.toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
});

it('desligar: apaga o segredo e marca a conta', async () => {
    mockConta = { username: 'ana@empresa.com', allowsBiometrics: true, hasBiometricToken: true };
    await tocar();
    expect(mockDeleteSecure).toHaveBeenCalledWith('BiometricToken.abcdef0123456789', expect.anything());
    expect(mockSaveUserCredentials).toHaveBeenCalledWith(expect.objectContaining({ allowsBiometrics: false, hasBiometricToken: false }));
});
