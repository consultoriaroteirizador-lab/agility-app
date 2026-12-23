/**
 * O que o SDK de GPS recebe para se autenticar. Com o token de rastreamento (`trk_`), só o header `Authorization`:
 * sem o bloco `authorization`, sem refresh token, sem refreshUrl. A config do SDK persiste entre execuções; o
 * `ready({ reset: true })` a regrava inteira, e o `setConfig` só acrescenta (doc do SDK), então quem troca o modo
 * no meio da sessão sobrescreve o refresh token gravado.
 */
import { cleanupBackgroundGeolocation, initializeBackgroundGeolocation, updateBackgroundGeolocationAuth } from '../backgroundLocationService';

const mockReady = jest.fn();
const mockSetConfig = jest.fn();

// O jest.mock sobe acima dos imports: a fábrica só usa o que é dela.
jest.mock('react-native-background-geolocation', () => {
    const listener = () => ({ remove: () => undefined });
    return {
        __esModule: true,
        default: {
            ready: (...a: unknown[]) => mockReady(...a),
            setConfig: (...a: unknown[]) => mockSetConfig(...a),
            stop: jest.fn(async () => ({})),
            getState: jest.fn(async () => ({ enabled: false })),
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
            NotificationPriority: { High: 1 },
        },
    };
});
jest.mock('../batteryOptimization', () => ({ offerBatteryOptimizationExemption: jest.fn() }));

const TRK = { token: 'trk_um', expiresAt: '2026-12-29T12:00:00.000Z' };
const SESSAO = { driverId: 'd1', tenantId: 't1', accessToken: 'jwt-1', refreshToken: 'refresh-offline-secreto', expiresAt: 1_800_000_000 };

beforeAll(() => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
});
beforeEach(() => {
    jest.clearAllMocks();
    mockReady.mockResolvedValue({ enabled: false });
    mockSetConfig.mockResolvedValue({});
});
afterEach(async () => {
    await cleanupBackgroundGeolocation();
});

describe('initializeBackgroundGeolocation', () => {
    it('com o token de rastreamento: só o header com trk_, sem bloco authorization nem refresh token', async () => {
        await initializeBackgroundGeolocation({ ...SESSAO, trackingToken: TRK });

        const config = mockReady.mock.calls[0][0];
        expect(config.reset).toBe(true);
        expect(config.http.headers).toEqual({ 'Content-Type': 'application/json', 'x-tenant-id': 't1', Authorization: 'Bearer trk_um' });
        expect(config).not.toHaveProperty('authorization');
        const texto = JSON.stringify(config);
        expect(texto).not.toContain('refresh-offline-secreto');
        expect(texto).not.toContain('jwt-1');
        expect(texto).not.toContain('refresh-token');
    });

    it('sem token de rastreamento (404 ou falha sem guardado): o JWT de antes, com o auto-refresh', async () => {
        await initializeBackgroundGeolocation(SESSAO);

        const config = mockReady.mock.calls[0][0];
        expect(config.http.headers.Authorization).toBe('Bearer jwt-1');
        expect(config.authorization).toMatchObject({ accessToken: 'jwt-1', refreshToken: 'refresh-offline-secreto' });
    });
});

describe('updateBackgroundGeolocationAuth', () => {
    it('no modo trk_: troca só o header, sem bloco authorization', async () => {
        await initializeBackgroundGeolocation({ ...SESSAO, trackingToken: TRK });
        await updateBackgroundGeolocationAuth({ ...SESSAO, trackingToken: { token: 'trk_dois', expiresAt: TRK.expiresAt } });

        expect(mockSetConfig).toHaveBeenCalledWith({ http: { headers: { Authorization: 'Bearer trk_dois', 'x-tenant-id': 't1' } } });
        expect(JSON.stringify(mockSetConfig.mock.calls)).not.toContain('refresh-offline-secreto');
    });

    it('do JWT para o trk_ na mesma sessão: sobrescreve o refresh token gravado no SDK', async () => {
        await initializeBackgroundGeolocation(SESSAO);
        await updateBackgroundGeolocationAuth({ ...SESSAO, trackingToken: TRK });

        const [config] = mockSetConfig.mock.calls[0];
        expect(config.http.headers.Authorization).toBe('Bearer trk_um');
        expect(config.authorization).toEqual({
            strategy: 'JWT',
            accessToken: 'trk_um',
            refreshToken: '',
            expires: Math.floor(Date.parse(TRK.expiresAt) / 1000),
        });
        expect(JSON.stringify(config)).not.toContain('refresh-offline-secreto');

        // A renovação seguinte, ainda na mesma sessão, também atualiza o bloco (senão o SDK seguiria com o trk_ velho).
        await updateBackgroundGeolocationAuth({ ...SESSAO, trackingToken: { token: 'trk_dois', expiresAt: TRK.expiresAt } });
        expect(mockSetConfig.mock.calls[1][0].authorization).toMatchObject({ accessToken: 'trk_dois', refreshToken: '' });
    });

    it('sem trk_ (fallback): o JWT de antes, com o auto-refresh', async () => {
        await initializeBackgroundGeolocation({ ...SESSAO, trackingToken: TRK });
        await updateBackgroundGeolocationAuth(SESSAO);

        const [config] = mockSetConfig.mock.calls[0];
        expect(config.http.headers.Authorization).toBe('Bearer jwt-1');
        expect(config.authorization).toMatchObject({ accessToken: 'jwt-1', refreshToken: 'refresh-offline-secreto' });
    });
});
