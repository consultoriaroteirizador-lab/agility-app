/**
 * Ciclo do segredo da digital na conta: o logout mantém (o motorista volta pela digital), "remover conta" apaga.
 * E a senha nunca é gravada, nem quando a digital está ligada.
 */
import React from 'react';

import TestRenderer, { act } from 'react-test-renderer';

import type { AuthCredentialsState } from '@/services/authCredentials/useAuthCredentialsService';

jest.mock('@/routes', () => ({ goLoginScreen: jest.fn() }));
jest.mock('@/services/authCredentials/authCredentialsStorage', () => ({
    authCredentialsStorage: { get: jest.fn().mockResolvedValue(null), set: jest.fn(), remove: jest.fn() },
}));

const mockSetItem = jest.fn().mockResolvedValue(undefined);
let mockStored: Record<string, unknown> = {};
jest.mock('@/services/storage/implementation/StorageSecurity', () => ({
    StorageSecurity: {
        getItem: jest.fn(async (key: string) => mockStored[key] ?? null),
        setItem: (key: string, value: unknown) => {
            mockStored[key] = value;
            return mockSetItem(key, value);
        },
        removeItem: jest.fn(async (key: string) => {
            delete mockStored[key];
        }),
    },
}));

const mockDeleteSecure = jest.fn().mockResolvedValue(undefined);
jest.mock('expo-secure-store', () => ({ deleteItemAsync: (...a: unknown[]) => mockDeleteSecure(...a) }));
jest.mock('expo-crypto', () => ({
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    digestStringAsync: jest.fn().mockResolvedValue('abcdef0123456789abcdef'),
}));

const mockRevogar = jest.fn().mockResolvedValue(undefined);
jest.mock('@/services/location/trackingToken', () => ({ revogarTokenDeRastreamento: (...a: unknown[]) => mockRevogar(...a) }));

/* eslint-disable @typescript-eslint/no-require-imports */
const { AuthCredentialsContext, AuthCredentialsProvider } = require('@/services/authCredentials/Providers/AuthCredentialsProvider');
const { userCredentialsStorage } = require('@/services/authCredentials/userCredentialsStorage');
/* eslint-enable @typescript-eslint/no-require-imports */

let ctx: AuthCredentialsState;
function Probe() {
    ctx = React.useContext(AuthCredentialsContext);
    return null;
}

const CONTA = { username: 'ana@empresa.com', name: 'Ana', allowsBiometrics: true, hasBiometricToken: true };
const flush = () => act(async () => { await new Promise((r) => setImmediate(r)); });

async function montar() {
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(<AuthCredentialsProvider><Probe /></AuthCredentialsProvider>);
    });
    await flush();
    return tree;
}

beforeEach(() => {
    jest.clearAllMocks();
    mockStored = { UserCredentialsAgilityApp: [CONTA], UserCredentialsCurrentAgilityApp: CONTA };
});

it('remover conta apaga o segredo da digital dela', async () => {
    const tree = await montar();
    await act(async () => {
        await ctx.removeUserCredentials(CONTA);
    });
    expect(mockDeleteSecure).toHaveBeenCalledWith('BiometricToken.abcdef0123456789', { keychainService: 'agility-biometric-token' });
    expect(mockStored.UserCredentialsAgilityApp).toEqual([]);
    act(() => tree.unmount());
});

it('logout mantém o segredo e a conta', async () => {
    const tree = await montar();
    await act(async () => {
        await ctx.removeCredentials();
    });
    expect(mockDeleteSecure).not.toHaveBeenCalled();
    expect(mockStored.UserCredentialsAgilityApp).toEqual([CONTA]);
    act(() => tree.unmount());
});

it('logout revoga o token de rastreamento (melhor esforço) e apaga o guardado', async () => {
    const tree = await montar();
    await act(async () => {
        await ctx.removeCredentials();
    });
    expect(mockRevogar).toHaveBeenCalledTimes(1);
    act(() => tree.unmount());
});

it('a senha nunca é gravada, nem com a digital ligada; outra conta antiga mantém a dela até entrar', async () => {
    const antiga = { username: 'bia@empresa.com', password: 'velha', allowsBiometrics: true };
    mockStored = { UserCredentialsAgilityApp: [antiga] };
    await userCredentialsStorage.setInAll({ ...CONTA, password: 'Senha123' });
    await userCredentialsStorage.setCurrent({ ...CONTA, password: 'Senha123' });
    const lista = mockStored.UserCredentialsAgilityApp as { username: string; password?: string }[];
    expect(lista.find((c) => c.username === CONTA.username)).not.toHaveProperty('password');
    expect(lista.find((c) => c.username === antiga.username)?.password).toBe('velha');
    expect(mockStored.UserCredentialsCurrentAgilityApp).not.toHaveProperty('password');
});
