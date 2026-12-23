/**
 * Depois do login, a pergunta "Deseja ativar a biometria?" só aparece quando o aparelho tem biometria forte
 * cadastrada (a mesma checagem do login pela digital). Sem ela (celular sem digital, navegador) o fluxo segue
 * para a home e nada é gravado na conta: se o motorista cadastrar a digital depois, a pergunta volta.
 */
import React from 'react';

import TestRenderer, { act } from 'react-test-renderer';

import { goHomeScreen, goRegisterAllowsBiometricScreen } from '@/routes/routesService';

let mockCanUse = false;
jest.mock('expo-secure-store', () => ({
  canUseBiometricAuthentication: () => mockCanUse,
}));

const mockSaveUserCredentials = jest.fn();
let mockAuthState: Record<string, unknown> = {};
jest.mock('@/services', () => ({
  useAuthCredentialsService: () => mockAuthState,
  NotificationProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/services/authCredentials/Providers/AuthCredentialsProvider', () => ({
  AuthCredentialsProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/services/tenantStorage/Providers/TenantProvider', () => ({
  TenantProvider: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('@/routes/routesService', () => ({
  goHomeScreen: jest.fn(),
  goLoginScreen: jest.fn(),
  goRegisterAllowsBiometricScreen: jest.fn(),
  goUpdateVersionScreen: jest.fn(),
}));
jest.mock('expo-router', () => ({ Slot: () => null, useSegments: () => [] }));
jest.mock('@/components', () => ({ ActivityIndicator: () => null, Box: () => null }));
jest.mock('@/components/ModalError/ModalError', () => ({ ModalError: () => null }));
jest.mock('@/components/Toast/Toast', () => ({ Toast: () => null }));
jest.mock('@/domain/mobileVersion/useCase', () => ({ useCheckVersion: () => ({ checkVersion: undefined }) }));
jest.mock('@/hooks', () => ({ useLoadFonts: () => ({ fontsLoaded: true }), useInvalidQueryLogout: () => jest.fn() }));
jest.mock('@/services/network/onlineManagerSetup', () => ({ setupOnlineManager: jest.fn() }));
jest.mock('@/services/offline/PersistedQueryGate', () => ({ PersistedQueryGate: () => null }));
jest.mock('@/services/offline/usePersistedCacheLifecycle', () => ({ usePersistedCacheLifecycle: jest.fn() }));
jest.mock('@/services/outbox', () => ({ useOutboxOwner: () => null }));

// eslint-disable-next-line import/first
import { InitialLayout } from '../_layout';

const sessao = { accessToken: 'a', refreshToken: 'r' };
const conta = (allowsBiometrics?: boolean) => ({ username: 'motorista@x.com', name: 'M', allowsBiometrics });

function renderizar(state: Record<string, unknown>) {
  mockAuthState = { isLoading: false, saveUserCredentials: mockSaveUserCredentials, ...state };
  let r: TestRenderer.ReactTestRenderer | undefined;
  act(() => {
    r = TestRenderer.create(<InitialLayout />);
  });
  return r!;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockCanUse = false;
});

describe('InitialLayout: pergunta da biometria depois do login', () => {
  it('sem biometria no aparelho não oferece a ativação, vai para a home e não grava nada', () => {
    mockCanUse = false;
    renderizar({ authCredentials: sessao, userCredentialsCurrent: conta(undefined) });
    expect(goRegisterAllowsBiometricScreen).not.toHaveBeenCalled();
    expect(goHomeScreen).toHaveBeenCalledTimes(1);
    expect(mockSaveUserCredentials).not.toHaveBeenCalled();
  });

  it('sem biometria e sem conta salva ainda também vai para a home', () => {
    mockCanUse = false;
    renderizar({ authCredentials: sessao, userCredentialsCurrent: null });
    expect(goRegisterAllowsBiometricScreen).not.toHaveBeenCalled();
    expect(goHomeScreen).toHaveBeenCalledTimes(1);
  });

  it('com biometria no aparelho e conta sem decisão oferece a ativação (e não passa pela home)', () => {
    mockCanUse = true;
    renderizar({ authCredentials: sessao, userCredentialsCurrent: conta(undefined) });
    expect(goRegisterAllowsBiometricScreen).toHaveBeenCalledTimes(1);
    expect(goHomeScreen).not.toHaveBeenCalled();
  });

  it.each([true, false])('com biometria e allowsBiometrics já decidido (%s) vai para a home', (decidido) => {
    mockCanUse = true;
    renderizar({ authCredentials: sessao, userCredentialsCurrent: conta(decidido) });
    expect(goRegisterAllowsBiometricScreen).not.toHaveBeenCalled();
    expect(goHomeScreen).toHaveBeenCalledTimes(1);
  });
});
