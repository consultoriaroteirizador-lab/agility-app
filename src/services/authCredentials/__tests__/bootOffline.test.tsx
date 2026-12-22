/**
 * Boot sem rede: refresh que falha por falta de rede NÃO desloga;
 * refresh recusado pelo servidor desloga.
 */
import React from 'react';

import TestRenderer, { act } from 'react-test-renderer';

import { authService } from '@/domain/Auth/authService';
import { goLoginScreen } from '@/routes';
import { authCredentialsStorage } from '@/services/authCredentials/authCredentialsStorage';
import {
  AuthCredentialsContext,
  AuthCredentialsProvider,
} from '@/services/authCredentials/Providers/AuthCredentialsProvider';

// O logout revoga o token de rastreamento com um DELETE de verdade: fora daqui, sem rede no teste.
jest.mock('@/services/location/trackingToken', () => ({ revogarTokenDeRastreamento: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/routes', () => ({
  goLoginScreen: jest.fn(),
  goHomeScreen: jest.fn(),
  goChanceTemporaryPasswordScreen: jest.fn(),
  goRegisterAllowsBiometricScreen: jest.fn(),
  goUpdateVersionScreen: jest.fn(),
  goForgotPasswordScreen: jest.fn(),
  goMenuScreen: jest.fn(),
}));

const mockAuthStorageGet = jest.fn();
jest.mock('@/services/authCredentials/authCredentialsStorage', () => ({
  authCredentialsStorage: {
    get: (...a: unknown[]) => mockAuthStorageGet(...a),
    set: jest.fn(),
    remove: jest.fn(),
  },
}));

jest.mock('@/services/authCredentials/userCredentialsStorage', () => ({
  userCredentialsStorage: {
    getAll: jest.fn().mockResolvedValue([]),
    getCurrent: jest.fn().mockResolvedValue(null),
    setCurrent: jest.fn(),
    setInAll: jest.fn(),
    remove: jest.fn(),
    removeCurrent: jest.fn(),
  },
}));

const b64url = (obj: object) =>
  Buffer.from(JSON.stringify(obj))
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const makeJwt = () => {
  const exp = Math.floor(Date.now() / 1000) - 60;
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: 'user-1', exp, name: 'Tester' })}.sig`;
};

const isoFromNow = (ms: number) => new Date(Date.now() + ms).toISOString();

// access vencido, refresh válido
const credsVencidas = () => ({
  accessToken: makeJwt(),
  refreshToken: 'refresh-abc',
  expiration: isoFromNow(-60 * 1000),
  expirationRefreshToken: isoFromNow(24 * 60 * 60 * 1000),
  createdAt: new Date().toISOString(),
  scope: '',
  tenantId: 'tenant-1',
  userStatus: 'ACTIVE',
});

const flush = () => act(async () => { await new Promise((r) => setImmediate(r)); });

let lastLoading: boolean | undefined;
function Probe() {
  lastLoading = React.useContext(AuthCredentialsContext).isLoading;
  return null;
}

describe('Boot com access vencido e refresh falhando', () => {
  let renderer: TestRenderer.ReactTestRenderer | null = null;
  let refreshSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthStorageGet.mockReset();
    mockAuthStorageGet.mockResolvedValue(credsVencidas());
    lastLoading = undefined;
  });

  afterEach(async () => {
    refreshSpy?.mockRestore();
    if (renderer) {
      await act(async () => { renderer!.unmount(); });
      renderer = null;
    }
  });

  async function mount() {
    await act(async () => {
      renderer = TestRenderer.create(<AuthCredentialsProvider><Probe /></AuthCredentialsProvider>);
    });
    await flush();
  }

  it('a) sem rede: não desloga, não apaga credenciais e libera o boot', async () => {
    refreshSpy = jest
      .spyOn(authService, 'refreshToken')
      .mockRejectedValue({ error: { code: 'AU-000' } });
    await mount();

    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(goLoginScreen).not.toHaveBeenCalled();
    expect(authCredentialsStorage.remove).not.toHaveBeenCalled();
    expect(lastLoading).toBe(false);
  });

  it('b) refresh recusado (400): desloga uma vez', async () => {
    refreshSpy = jest
      .spyOn(authService, 'refreshToken')
      .mockRejectedValue({ response: { status: 400 } });
    await mount();

    expect(goLoginScreen).toHaveBeenCalledTimes(1);
    expect(lastLoading).toBe(false);
  });
});
