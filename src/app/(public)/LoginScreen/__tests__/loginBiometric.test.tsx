/**
 * Login pela digital: ela libera a senha guardada da conta, então o PIN/padrão do aparelho não pode
 * fazer o mesmo (auditoria de segurança de 09/2026). "Usar senha" deixa o motorista no formulário.
 */
import React from 'react';

import TestRenderer, { act } from 'react-test-renderer';

const mockAuthenticate = jest.fn();
jest.mock('expo-local-authentication', () => ({
    hasHardwareAsync: jest.fn().mockResolvedValue(true),
    isEnrolledAsync: jest.fn().mockResolvedValue(true),
    authenticateAsync: (...args: unknown[]) => mockAuthenticate(...args),
}));

jest.mock('@/routes/routesService', () => ({ goFirstAccessPasswordScreen: jest.fn() }));

const CONTA = { username: 'motorista@empresa.com', password: 'Senha123', name: 'Motorista', alias: '', allowsBiometrics: true };
jest.mock('@/services', () => ({
    useAuthCredentialsService: () => ({
        userCredentialsCurrent: CONTA,
        userCredentialsList: [CONTA],
        isLoading: false,
        saveUserCredentials: jest.fn(),
        removeUserCredentials: jest.fn(),
    }),
    useNotification: () => ({ deviceId: 'device-1' }),
    useTenantService: () => ({ tenantInfo: { tenantCode: 'transportadora-express' }, saveTenant: jest.fn() }),
}));

const mockSignIn = jest.fn();
jest.mock('@/domain/Auth/useCases/useAuthSignIn', () => ({
    useAuthSignIn: () => ({ signIn: mockSignIn, isLoading: false }),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useLoginController } = require('../_hooks/useLoginController');

function Harness() {
    useLoginController();
    return null;
}

async function abrirLogin(): Promise<TestRenderer.ReactTestRenderer> {
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(<Harness />);
    });
    return tree;
}

beforeEach(() => jest.clearAllMocks());

it('pede só a biometria: o PIN do aparelho não libera a senha guardada', async () => {
    mockAuthenticate.mockResolvedValue({ success: false, error: 'user_cancel' });
    const tree = await abrirLogin();

    expect(mockAuthenticate).toHaveBeenCalledTimes(1);
    expect(mockAuthenticate.mock.calls[0][0]).toMatchObject({ disableDeviceFallback: true });
    act(() => tree.unmount());
});

it('digital aceita: entra com a conta guardada', async () => {
    mockAuthenticate.mockResolvedValue({ success: true });
    const tree = await abrirLogin();

    expect(mockSignIn).toHaveBeenCalledWith({
        emailOrUsername: 'motorista@empresa.com',
        password: 'Senha123',
        tenantCode: 'transportadora-express',
    });
    act(() => tree.unmount());
});

it('"Usar senha": não entra, o motorista segue no formulário', async () => {
    mockAuthenticate.mockResolvedValue({ success: false, error: 'user_fallback' });
    const tree = await abrirLogin();

    expect(mockSignIn).not.toHaveBeenCalled();
    act(() => tree.unmount());
});
