/**
 * O provider pede o token de rastreamento antes de configurar o SDK (início do rastreamento) e de novo ao voltar ao
 * primeiro plano, quando falta pouco para vencer. Sem token (404, falha sem guardado), o SDK segue com o JWT.
 */
import React from 'react';
import { AppState } from 'react-native';

import TestRenderer, { act } from 'react-test-renderer';

const mockObter = jest.fn();
jest.mock('@/services/location/trackingToken', () => ({
    obterTokenDeRastreamento: (...a: unknown[]) => mockObter(...a),
}));

const mockInit = jest.fn();
jest.mock('@/services/location/backgroundLocationService', () => ({
    initializeBackgroundGeolocation: (...a: unknown[]) => mockInit(...a),
    cleanupBackgroundGeolocation: jest.fn(),
    onAuthRefreshed: () => () => undefined,
    requestCurrentPosition: jest.fn(),
}));
const mockUpdateAuth = jest.fn();
jest.mock('@/services/location', () => ({
    useLocationTracking: (driverId: string | null) => ({ driverId, startTracking: jest.fn(async () => {}), stopTracking: jest.fn(async () => {}) }),
    updateBackgroundGeolocationAuth: (...a: unknown[]) => mockUpdateAuth(...a),
}));

const mockCredenciais = { accessToken: 'jwt-1', tenantId: 't1', refreshToken: 'refresh-1', expiration: undefined };
jest.mock('@/services', () => ({
    useAuthCredentialsService: () => ({ authCredentials: mockCredenciais, userAuth: { driverId: 'd1' }, saveCredentials: jest.fn() }),
}));
jest.mock('@tanstack/react-query', () => ({ useIsRestoring: () => false, useQueryClient: () => ({}) }));
jest.mock('@/domain/agility/driver/useCase', () => ({ useFindOneDriver: () => ({ driver: { isAvailable: false }, isLoading: false }) }));
jest.mock('@/domain/agility/routing/useCase', () => ({ useFindMyActiveRoutings: () => ({ routings: [], isLoading: false }) }));
jest.mock('@/domain/agility/tracking', () => ({
    useTrackingWebSocket: () => ({ connect: jest.fn(), disconnect: jest.fn(), reconnect: jest.fn() }),
}));
jest.mock('@/domain/agility/tracking/invalidateCoalesced', () => ({ invalidateCoalesced: jest.fn() }));
jest.mock('@/domain/Auth/authAdapter', () => ({ authAdapter: {} }));
jest.mock('@/services/geofence', () => ({ initializeGeofenceService: jest.fn(), cleanupGeofenceService: jest.fn() }));
jest.mock('@/services/offer/OfferAlertProvider', () => ({ useOfferAlert: () => ({ pushOffer: jest.fn() }) }));
jest.mock('@/services/offline/centralReview', () => ({ recordCentralReview: jest.fn() }));
jest.mock('@/services/outbox/useOutboxSync', () => ({ useOutboxOwner: () => 't1:d1' }));
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: jest.fn() }) }));
jest.mock('@/services/network/logDeFalha', () => ({ logDeFalha: jest.fn() }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { LocationTrackingProvider } = require('../LocationTrackingProvider');

const TRK = { token: 'trk_um', expiresAt: '2026-12-29T12:00:00.000Z' };
const flush = () => act(async () => { await new Promise((r) => setImmediate(r)); });

let appStateListener: ((s: string) => void) | undefined;
let tree: TestRenderer.ReactTestRenderer | undefined;

beforeAll(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
});
beforeEach(() => {
    jest.clearAllMocks();
    mockInit.mockResolvedValue({ enabled: false });
    mockUpdateAuth.mockResolvedValue(undefined);
    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, cb) => {
        appStateListener = cb as (s: string) => void;
        return { remove: jest.fn() } as never;
    });
});
afterEach(() => {
    if (tree) act(() => tree!.unmount());
    tree = undefined;
});

async function montar() {
    await act(async () => {
        tree = TestRenderer.create(<LocationTrackingProvider>{null}</LocationTrackingProvider>);
    });
    await flush();
}

it('início: pede um token novo e o SDK nasce com ele', async () => {
    mockObter.mockResolvedValue(TRK);
    await montar();

    expect(mockObter).toHaveBeenCalledWith({ tenantId: 't1', driverId: 'd1' }, { forcar: true });
    expect(mockInit).toHaveBeenCalledWith(expect.objectContaining({ driverId: 'd1', tenantId: 't1', trackingToken: TRK }));
    expect(mockObter.mock.invocationCallOrder[0]).toBeLessThan(mockInit.mock.invocationCallOrder[0]);
    // A rotação do JWT empurra para o SDK o trk_, não o JWT.
    expect(mockUpdateAuth).toHaveBeenLastCalledWith(expect.objectContaining({ trackingToken: TRK }));
});

it('sem token (404, falha sem guardado): o SDK nasce com o JWT de antes', async () => {
    mockObter.mockResolvedValue(null);
    await montar();

    expect(mockInit).toHaveBeenCalledWith(expect.objectContaining({ accessToken: 'jwt-1', refreshToken: 'refresh-1' }));
    expect(mockInit.mock.calls[0][0].trackingToken).toBeUndefined();
});

it('volta ao primeiro plano: pede sem forçar e, vindo outro token, o SDK recebe o novo', async () => {
    mockObter.mockResolvedValue(TRK);
    await montar();
    const NOVO = { token: 'trk_dois', expiresAt: '2027-01-05T12:00:00.000Z' };
    mockObter.mockResolvedValue(NOVO);

    await act(async () => {
        appStateListener?.('background');
    });
    await act(async () => {
        appStateListener?.('active');
    });
    await flush();

    expect(mockObter).toHaveBeenLastCalledWith({ tenantId: 't1', driverId: 'd1' }, { forcar: false, emUso: TRK });
    expect(mockUpdateAuth).toHaveBeenLastCalledWith(expect.objectContaining({ trackingToken: NOVO }));
});
