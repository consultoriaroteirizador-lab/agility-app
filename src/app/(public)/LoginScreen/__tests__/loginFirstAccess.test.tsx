/**
 * Login com a senha provisória: o 403 PASSWORD_CHANGE_REQUIRED abre "Defina sua
 * nova senha" em vez de mostrar erro. O 403 ACCOUNT_NOT_FULLY_SET_UP deixa de
 * mandar o motorista "verificar o e-mail".
 */
import React from 'react';

import TestRenderer, { act } from 'react-test-renderer';

import { clearPendingFirstAccess, getPendingFirstAccess } from '@/domain/Auth/firstAccess';

jest.mock('expo-local-authentication', () => ({
    hasHardwareAsync: jest.fn().mockResolvedValue(false),
    isEnrolledAsync: jest.fn().mockResolvedValue(false),
    authenticateAsync: jest.fn(),
}));

const mockGoFirstAccess = jest.fn();
jest.mock('@/routes/routesService', () => ({ goFirstAccessPasswordScreen: () => mockGoFirstAccess() }));

jest.mock('@/services', () => ({
    useAuthCredentialsService: () => ({
        userCredentialsCurrent: null,
        userCredentialsList: [],
        isLoading: false,
        saveUserCredentials: jest.fn(),
        removeUserCredentials: jest.fn(),
    }),
    useNotification: () => ({ deviceId: null }),
    useTenantService: () => ({ tenantInfo: null, saveTenant: jest.fn() }),
}));

const mockSignIn = jest.fn();
let signInOptions: any;
jest.mock('@/domain/Auth/useCases/useAuthSignIn', () => ({
    useAuthSignIn: (options: any) => {
        signInOptions = options;
        return { signIn: mockSignIn, isLoading: false };
    },
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { useLoginController } = require('../_hooks/useLoginController');

let controller: any;
function Harness() {
    controller = useLoginController();
    return null;
}

let tree: TestRenderer.ReactTestRenderer;
beforeEach(() => {
    jest.clearAllMocks();
    clearPendingFirstAccess();
    act(() => {
        tree = TestRenderer.create(<Harness />);
    });
    act(() => {
        controller.setIsEmailField(true);
    });
});
afterEach(() => act(() => tree.unmount()));

it('403 PASSWORD_CHANGE_REQUIRED: guarda o token com o CPF e a empresa digitados e abre a tela de nova senha', () => {
    act(() =>
        controller.handleSubmitForm({ tenantCode: 'transportadora-express', email: '12345678901', password: 'Provisoria1' }),
    );
    expect(mockSignIn).toHaveBeenCalledWith({
        emailOrUsername: '12345678901',
        password: 'Provisoria1',
        tenantCode: 'transportadora-express',
    });

    act(() =>
        signInOptions.onError({
            success: false,
            error: { code: 'PASSWORD_CHANGE_REQUIRED', message: 'Primeiro acesso', setupToken: 'b'.repeat(64) },
        }),
    );

    expect(mockGoFirstAccess).toHaveBeenCalled();
    expect(getPendingFirstAccess()).toEqual({
        setupToken: 'b'.repeat(64),
        emailOrUsername: '12345678901',
        tenantCode: 'transportadora-express',
    });
    expect(controller.messageError).toBeUndefined();
});

it('403 ACCOUNT_NOT_FULLY_SET_UP: mensagem sem "e-mail", sem abrir a tela', () => {
    act(() => controller.handleSubmitForm({ tenantCode: 'x', email: 'u@x.com', password: 'p' }));
    act(() =>
        signInOptions.onError({
            success: false,
            error: {
                code: 'ACCOUNT_NOT_FULLY_SET_UP',
                message: 'Conta não está totalmente configurada. Verifique seu e-mail para concluir o cadastro.',
            },
        }),
    );

    expect(mockGoFirstAccess).not.toHaveBeenCalled();
    expect(controller.messageError).not.toMatch(/e-mail/i);
});

it('401 comum continua mostrando a mensagem do back', () => {
    act(() => controller.handleSubmitForm({ tenantCode: 'x', email: 'u@x.com', password: 'errada' }));
    act(() => signInOptions.onError({ success: false, error: { code: 'UNAUTHORIZED', message: 'Credenciais inválidas' } }));

    expect(controller.messageError).toBe('Credenciais inválidas');
    expect(mockGoFirstAccess).not.toHaveBeenCalled();
});
