import { buildFuelEntryFormData, entryDiffersFromPayload, parseHourMeter, validateFuelForm, type FuelFormState } from '../fuelEntryForm';

// F3 itens 19 e 20: o veículo L/h lança o horímetro do painel; o envio leva a posição do celular quando há.
class FakeFormData {
    entries: [string, unknown][] = [];
    append(k: string, v: unknown) { this.entries.push([k, v]); }
}

const FOTO = { uri: 'file://x.jpg', width: 1, height: 1 };
const valido: FuelFormState = {
    fuelType: 'DIESEL', litersText: '52,5', totalValueCents: 31500, odometerText: '', hourMeterText: '1010,5', fullTank: true,
    paidBy: 'COMPANY', stationName: '', photo: FOTO, odometerPhoto: FOTO,
};

describe('parseHourMeter', () => {
    it.each([['1010,5', 1010.5], ['1.010,5', 1010.5], ['1010', 1010], ['0', 0]])('%p → %p', (t, n) => expect(parseHourMeter(t)).toBe(n));
    it.each([['1010,55'], ['-1'], ['abc'], [''], ['1.000.000']])('%p é recusado', (t) => expect(parseHourMeter(t)).toBeNull());
});

describe('validateFuelForm por tipo de eficiência', () => {
    it('L/h: manda o horímetro e não o odômetro', () => {
        const { payload, problem } = validateFuelForm({ ...valido, odometerText: '48210' }, 'L_H');
        expect(problem).toBeNull();
        expect(payload).toMatchObject({ hourMeter: 1010.5 });
        expect(payload).not.toHaveProperty('odometerKm');
    });

    it('L/h sem horímetro: erro', () => {
        expect(validateFuelForm({ ...valido, hourMeterText: '' }, 'L_H').problem).toBe('Informe o horímetro do painel, em horas (ex.: 1010,5)');
    });

    it('L/h sem a foto do painel: pede a foto do horímetro', () => {
        expect(validateFuelForm({ ...valido, odometerPhoto: null }, 'L_H').problem).toBe('Tire a foto do horímetro para enviar');
    });

    it('km/L sem odômetro: erro, mesmo com horímetro digitado', () => {
        expect(validateFuelForm(valido, 'KM_L').problem).toBe('Informe o odômetro do painel, em km');
    });

    it('km/L: o horímetro digitado não vai', () => {
        const { payload } = validateFuelForm({ ...valido, odometerText: '48210' });
        expect(payload).toMatchObject({ odometerKm: 48210 });
        expect(payload).not.toHaveProperty('hourMeter');
    });
});

describe('buildFuelEntryFormData: horímetro e posição', () => {
    const original = globalThis.FormData;
    beforeAll(() => { (globalThis as any).FormData = FakeFormData; });
    afterAll(() => { globalThis.FormData = original; });
    const p = { fuelType: 'DIESEL' as const, liters: 52.5, totalValue: 315, hourMeter: 1010.5, fullTank: true, paidBy: 'COMPANY' as const };
    const keys = (fd: FakeFormData) => Object.fromEntries(fd.entries.filter(([, v]) => typeof v === 'string'));

    it('envia o horímetro com ponto e não envia odômetro', () => {
        const fd = buildFuelEntryFormData(p, FOTO as any, FOTO as any, 'k') as unknown as FakeFormData;
        expect(keys(fd).hourMeter).toBe('1010.5');
        expect(keys(fd)).not.toHaveProperty('odometerKm');
    });

    it('com coords { latitude: 0, longitude: -46 } envia as duas', () => {
        const fd = buildFuelEntryFormData(p, FOTO as any, FOTO as any, 'k', { latitude: 0, longitude: -46 }) as unknown as FakeFormData;
        expect(keys(fd)).toMatchObject({ latitude: '0', longitude: '-46' });
    });

    it('com coords undefined não envia nenhuma e avisa que a posição ficou indisponível', () => {
        const fd = buildFuelEntryFormData(p, FOTO as any, FOTO as any, 'k', undefined) as unknown as FakeFormData;
        expect(keys(fd)).not.toHaveProperty('latitude');
        expect(keys(fd)).not.toHaveProperty('longitude');
        expect(keys(fd).positionUnavailable).toBe('true');
    });

    it('com posição não manda o aviso', () => {
        const fd = buildFuelEntryFormData(p, FOTO as any, FOTO as any, 'k', { latitude: -23.5, longitude: -46.7 }) as unknown as FakeFormData;
        expect(keys(fd)).not.toHaveProperty('positionUnavailable');
    });
});

describe('entryDiffersFromPayload com horímetro', () => {
    const base = { totalValue: 315, liters: 52.5, paidBy: 'COMPANY' as const, odometerKm: null };
    it('mesmo horímetro: igual', () => {
        expect(entryDiffersFromPayload({ ...base, hourMeter: 1010.5 }, { ...base, odometerKm: undefined, hourMeter: 1010.5 })).toBe(false);
    });
    it('horímetro diferente: difere', () => {
        expect(entryDiffersFromPayload({ ...base, hourMeter: 1000 }, { ...base, odometerKm: undefined, hourMeter: 1010.5 })).toBe(true);
    });
});
