/**
 * Token só de rastreamento (`trk_`): o SDK de GPS manda as posições com ele, e não mais com o JWT e o refresh token
 * offline da conta. O app pede, guarda por conta e renova; 404 (rota ainda não publicada) volta ao JWT de antes.
 */
import { obterTokenDeRastreamento, revogarTokenDeRastreamento, TRACKING_TOKEN_KEY } from '../trackingToken';

const mockPost = jest.fn();
jest.mock('@/api/apiConfig', () => ({ apiAgility: { post: (...a: unknown[]) => mockPost(...a) } }));

const mockDelete = jest.fn();
jest.mock('axios', () => ({ __esModule: true, default: { delete: (...a: unknown[]) => mockDelete(...a) } }));

jest.mock('@/config/urls', () => ({ urls: { agilityApi: 'https://api.teste' } }));

let mockStored: Record<string, unknown> = {};
const mockGetItem = jest.fn(async (key: string) => mockStored[key] ?? null);
jest.mock('@/services/storage/implementation/StorageSecurity', () => ({
    StorageSecurity: {
        getItem: (key: string) => mockGetItem(key),
        setItem: jest.fn(async (key: string, value: unknown) => {
            mockStored[key] = value;
        }),
        removeItem: jest.fn(async (key: string) => {
            delete mockStored[key];
        }),
    },
}));

const DIA = 24 * 60 * 60 * 1000;
const ANA = { tenantId: 't1', driverId: 'd1' };
const BETO = { tenantId: 't1', driverId: 'd2' };
const emDias = (d: number) => new Date(Date.now() + d * DIA).toISOString();
const resposta = (token: string, expiresAt: string) => ({ data: { success: true, result: { token, expiresAt } } });
const comStatus = (status: number) => ({ error: { message: 'x' }, response: { status } });
const guardar = (token: string, expiresAt: string, owner = 't1:d1') => {
    mockStored[TRACKING_TOKEN_KEY] = { token, expiresAt, owner };
};

beforeEach(() => {
    jest.clearAllMocks();
    mockStored = {};
    mockDelete.mockResolvedValue({});
});

describe('obterTokenDeRastreamento', () => {
    it('forçado (início do rastreamento): pede ao back, guarda com o dono e devolve', async () => {
        const expiresAt = emDias(7);
        mockPost.mockResolvedValue(resposta('trk_novo', expiresAt));
        guardar('trk_velho', emDias(6));

        await expect(obterTokenDeRastreamento(ANA, { forcar: true })).resolves.toEqual({ token: 'trk_novo', expiresAt });

        expect(mockPost).toHaveBeenCalledWith('/tracking/token');
        expect(mockStored[TRACKING_TOKEN_KEY]).toEqual({ token: 'trk_novo', expiresAt, owner: 't1:d1' });
    });

    it('sem forçar, o guardado da conta com 2 dias ou mais: usa sem pedir', async () => {
        const expiresAt = emDias(3);
        guardar('trk_guardado', expiresAt);
        await expect(obterTokenDeRastreamento(ANA, { forcar: false })).resolves.toEqual({ token: 'trk_guardado', expiresAt });
        expect(mockPost).not.toHaveBeenCalled();
    });

    it('sem forçar, faltando menos de 2 dias: pede um novo', async () => {
        guardar('trk_guardado', emDias(1.9));
        mockPost.mockResolvedValue(resposta('trk_novo', emDias(7)));
        await expect(obterTokenDeRastreamento(ANA, { forcar: false })).resolves.toMatchObject({ token: 'trk_novo' });
    });

    it('o guardado de outra conta não serve, nem quando o pedido falha', async () => {
        guardar('trk_da_ana', emDias(5));
        mockPost.mockRejectedValue(comStatus(500));
        await expect(obterTokenDeRastreamento(BETO, { forcar: false })).resolves.toBeNull();
        expect(mockPost).toHaveBeenCalled();
    });

    it('404 (rota não publicada): null, o rastreamento segue com o JWT, e o guardado sai', async () => {
        guardar('trk_guardado', emDias(5));
        mockPost.mockRejectedValue(comStatus(404));
        await expect(obterTokenDeRastreamento(ANA, { forcar: true })).resolves.toBeNull();
        expect(mockStored[TRACKING_TOKEN_KEY]).toBeUndefined();
    });

    it('outro erro (5xx, sem rede): usa o guardado ainda válido', async () => {
        const expiresAt = emDias(1);
        guardar('trk_guardado', expiresAt);
        mockPost.mockRejectedValue(comStatus(503));
        await expect(obterTokenDeRastreamento(ANA, { forcar: true })).resolves.toEqual({ token: 'trk_guardado', expiresAt });
        mockPost.mockRejectedValue({ error: { code: 'AU-000' } });
        await expect(obterTokenDeRastreamento(ANA, { forcar: true })).resolves.toEqual({ token: 'trk_guardado', expiresAt });
    });

    it('outro erro sem guardado (o cofre não gravou): o token em uso ainda válido', async () => {
        const emUso = { token: 'trk_em_uso', expiresAt: emDias(1) };
        mockPost.mockRejectedValue(comStatus(500));
        await expect(obterTokenDeRastreamento(ANA, { forcar: false, emUso })).resolves.toEqual(emUso);
        await expect(
            obterTokenDeRastreamento(ANA, { forcar: false, emUso: { token: 'trk_vencido', expiresAt: emDias(-1) } }),
        ).resolves.toBeNull();
    });

    it('sem forçar e sem guardado, o em uso com 2 dias ou mais: usa sem pedir', async () => {
        const emUso = { token: 'trk_em_uso', expiresAt: emDias(5) };
        await expect(obterTokenDeRastreamento(ANA, { forcar: false, emUso })).resolves.toEqual(emUso);
        expect(mockPost).not.toHaveBeenCalled();
    });

    it('outro erro e o guardado já venceu: null (o JWT de antes)', async () => {
        guardar('trk_vencido', emDias(-0.1));
        mockPost.mockRejectedValue(comStatus(500));
        await expect(obterTokenDeRastreamento(ANA, { forcar: true })).resolves.toBeNull();
    });

    it('resposta sem trk_ ou sem validade: não vai para o SDK', async () => {
        mockPost.mockResolvedValue(resposta('eyJhbGciOi.jwt', emDias(7)));
        await expect(obterTokenDeRastreamento(ANA, { forcar: true })).resolves.toBeNull();
        mockPost.mockResolvedValue(resposta('trk_x', 'nunca'));
        await expect(obterTokenDeRastreamento(ANA, { forcar: true })).resolves.toBeNull();
        expect(mockStored[TRACKING_TOKEN_KEY]).toBeUndefined();
    });

    it('o pedido que não responde no teto não segura o rastreamento: usa o guardado', async () => {
        const expiresAt = emDias(4);
        guardar('trk_guardado', expiresAt);
        mockPost.mockReturnValue(new Promise(() => undefined));
        await expect(obterTokenDeRastreamento(ANA, { forcar: true, tetoMs: 10 })).resolves.toEqual({ token: 'trk_guardado', expiresAt });
    });

    it('o cofre falha na leitura: segue como sem guardado', async () => {
        mockGetItem.mockRejectedValueOnce(new Error('keystore'));
        mockPost.mockResolvedValue(resposta('trk_novo', emDias(7)));
        await expect(obterTokenDeRastreamento(ANA, { forcar: false })).resolves.toMatchObject({ token: 'trk_novo' });
    });
});

describe('revogarTokenDeRastreamento (logout)', () => {
    it('com sessão: DELETE com o JWT da sessão (sem o interceptor de refresh) e apaga o guardado', async () => {
        guardar('trk_guardado', emDias(5));
        await revogarTokenDeRastreamento({ accessToken: 'jwt-da-sessao', tenantId: 't1' });
        expect(mockDelete).toHaveBeenCalledWith('https://api.teste/tracking/token', {
            headers: { Authorization: 'Bearer jwt-da-sessao', 'x-tenant-id': 't1' },
            timeout: expect.any(Number),
        });
        expect(mockStored[TRACKING_TOKEN_KEY]).toBeUndefined();
    });

    it('o DELETE falha (sem rede, sessão vencida): não rejeita e apaga o guardado', async () => {
        guardar('trk_guardado', emDias(5));
        mockDelete.mockRejectedValue(comStatus(401));
        await expect(revogarTokenDeRastreamento({ accessToken: 'jwt', tenantId: 't1' })).resolves.toBeUndefined();
        expect(mockStored[TRACKING_TOKEN_KEY]).toBeUndefined();
    });

    it('sem sessão: só apaga o guardado', async () => {
        guardar('trk_guardado', emDias(5));
        await revogarTokenDeRastreamento(null);
        expect(mockDelete).not.toHaveBeenCalled();
        expect(mockStored[TRACKING_TOKEN_KEY]).toBeUndefined();
    });
});
