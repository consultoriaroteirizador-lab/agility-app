/**
 * Com `stopOnTerminate: false`, o SDK guarda `enabled` entre aberturas do app.
 * Quando o motorista reabre o app com o rastreamento ligado, o `ready()` já
 * religa o GPS sozinho e devolve `enabled: true`. Um `start()` nosso por cima
 * desse religamento é recusado pelo SDK ("Waiting for previous start action to
 * complete"), e o erro interrompia o resto: o pedido da isenção de bateria, que
 * vem depois do start, nunca aparecia. Medido no aparelho em 17/12/2026.
 */
const mockGetState = jest.fn();
const mockStart = jest.fn();
const mockOfferBattery = jest.fn();

const subscription = { remove: jest.fn() };
const listener = () => subscription;

jest.mock('react-native-background-geolocation', () => ({
    __esModule: true,
    default: {
        ready: jest.fn(async () => ({ enabled: false })),
        getState: (...args: unknown[]) => mockGetState(...args),
        start: (...args: unknown[]) => mockStart(...args),
        setConfig: jest.fn(async () => ({})),
        requestPermission: jest.fn(async () => 3),
        onLocation: listener,
        onMotionChange: listener,
        onActivityChange: listener,
        onProviderChange: listener,
        onHttp: listener,
        onAuthorization: listener,
        onHeartbeat: listener,
        onGeofence: listener,
        onGeofencesChange: listener,
        DesiredAccuracy: { High: -1 },
        LogLevel: { Verbose: 5, Off: 0 },
        NotificationPriority: { Low: -1 },
    },
}));

jest.mock('../batteryOptimization', () => ({
    offerBatteryOptimizationExemption: (...args: unknown[]) => mockOfferBattery(...args),
}));

import {
    initializeBackgroundGeolocation,
    startBackgroundTracking,
} from '../backgroundLocationService';

describe('startBackgroundTracking', () => {
    beforeAll(async () => {
        jest.spyOn(console, 'log').mockImplementation(() => {});
        await initializeBackgroundGeolocation({
            driverId: 'driver-1',
            tenantId: 'tenant-1',
            accessToken: 'token',
            refreshToken: 'refresh',
        } as never);
    });

    beforeEach(() => {
        mockGetState.mockReset();
        mockStart.mockReset();
        mockOfferBattery.mockReset();
        mockStart.mockResolvedValue({ enabled: true });
    });

    it('SDK já religado pelo ready: não chama start de novo e ainda oferece a isenção de bateria', async () => {
        mockGetState.mockResolvedValue({ enabled: true });

        await startBackgroundTracking('driver-1');

        expect(mockStart).not.toHaveBeenCalled();
        expect(mockOfferBattery).toHaveBeenCalledTimes(1);
    });

    it('SDK desligado: chama start e oferece a isenção de bateria', async () => {
        mockGetState.mockResolvedValue({ enabled: false });

        await startBackgroundTracking('driver-1');

        expect(mockStart).toHaveBeenCalledTimes(1);
        expect(mockOfferBattery).toHaveBeenCalledTimes(1);
    });
});
