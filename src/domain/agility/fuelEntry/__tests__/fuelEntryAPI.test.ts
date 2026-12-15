import { fuelEntryAPI } from '../fuelEntryAPI';

const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('@/api/apiConfig', () => ({ apiAgility: { get: (...a: unknown[]) => mockGet(...a), post: (...a: unknown[]) => mockPost(...a) } }));

class FakeFormData {
    entries: [string, unknown][] = [];
    append(k: string, v: unknown) { this.entries.push([k, v]); }
}
const original = globalThis.FormData;
beforeAll(() => { (globalThis as any).FormData = FakeFormData; });
afterAll(() => { globalThis.FormData = original; });
beforeEach(() => { mockGet.mockReset(); mockPost.mockReset(); });

it('contexto: tira o envelope', async () => {
    mockGet.mockResolvedValue({ data: { success: true, result: { vehicleId: 'v1', plate: 'ABC1D23', defaultFuelType: 'DIESEL', lastOdometerKm: 48210, rechargeOnly: false } } });
    await expect(fuelEntryAPI.getContext()).resolves.toMatchObject({ plate: 'ABC1D23', lastOdometerKm: 48210 });
    expect(mockGet).toHaveBeenCalledWith('/fuel-entries/me/context');
});

const PAYLOAD = { fuelType: 'DIESEL' as const, liters: 45.5, totalValue: 250, odometerKm: 48210, fullTank: true, paidBy: 'COMPANY' as const };
const entradas = (body: unknown) => (body as FakeFormData).entries;

it('envio: um POST multipart com as fotos já comprimidas e o filledAt', async () => {
    mockPost.mockResolvedValue({ data: { success: true, result: { id: 'e1', odometerInconsistent: false } } });
    const r = await fuelEntryAPI.send({
        payload: PAYLOAD,
        receiptUri: 'file://nota-comprimida.jpg',
        odometerUri: 'file://odo-comprimida.jpg',
        idempotencyKey: 'key-9',
        filledAt: '2026-12-14T10:00:00.000Z',
    });
    expect(r).toEqual({ id: 'e1', odometerInconsistent: false });
    const [url, body, config] = mockPost.mock.calls[0];
    expect(url).toBe('/fuel-entries/me');
    expect(config).toEqual({ headers: { 'Content-Type': 'multipart/form-data' } });
    const receipt = entradas(body).find(([k]) => k === 'receipt')?.[1] as { uri: string; name: string; type: string };
    expect(receipt.uri).toBe('file://nota-comprimida.jpg');
    expect(receipt.type).toBe('image/jpeg');
    expect(receipt.name).toMatch(/^nota_\d+\.jpg$/);
    const odometro = entradas(body).find(([k]) => k === 'odometerPhoto')?.[1] as { uri: string; name: string; type: string };
    expect(odometro.uri).toBe('file://odo-comprimida.jpg');
    expect(odometro.name).toMatch(/^odometro_\d+\.jpg$/);
    expect(entradas(body).find(([k]) => k === 'idempotencyKey')?.[1]).toBe('key-9');
    expect(entradas(body).find(([k]) => k === 'filledAt')?.[1]).toBe('2026-12-14T10:00:00.000Z');
    expect(entradas(body).find(([k]) => k === 'liters')?.[1]).toBe('45.5');
});

it('envio: a posição vai junto quando existe', async () => {
    mockPost.mockResolvedValue({ data: { success: true, result: { id: 'e1' } } });
    await fuelEntryAPI.send({
        payload: PAYLOAD, receiptUri: 'a', odometerUri: 'b', idempotencyKey: 'k', filledAt: '2026-12-14T10:00:00.000Z',
        coords: { latitude: -23.5, longitude: -46.7 },
    });
    const body = mockPost.mock.calls[0][1];
    expect(entradas(body).find(([k]) => k === 'latitude')?.[1]).toBe('-23.5');
    expect(entradas(body).find(([k]) => k === 'longitude')?.[1]).toBe('-46.7');
});

it('lista: converte { data, total } na paginação do app', async () => {
    mockGet.mockResolvedValue({ data: { success: true, result: { data: [{ id: 'a' }], total: 41 } } });
    await expect(fuelEntryAPI.listMine(2, 20)).resolves.toEqual({ data: [{ id: 'a' }], meta: { page: 2, totalPages: 3, limit: 20, total: 41 } });
    expect(mockGet).toHaveBeenCalledWith('/fuel-entries/me', { params: { page: 2, limit: 20 } });
});

it('lista vazia: uma página só', async () => {
    mockGet.mockResolvedValue({ data: { success: true, result: { data: [], total: 0 } } });
    await expect(fuelEntryAPI.listMine(1, 20)).resolves.toEqual({ data: [], meta: { page: 1, totalPages: 1, limit: 20, total: 0 } });
});
