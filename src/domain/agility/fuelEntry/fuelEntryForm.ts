import type { EfficiencyType, FuelEntry, FuelPayer, FuelType, ReceiptPhoto } from './dto/types';

export const FUEL_TYPES: FuelType[] = ['DIESEL', 'GASOLINE', 'ETHANOL'];
const STATION_MAX = 120; // o @MaxLength do DTO; acima disso o back responde em inglês

export interface FuelFormState {
    fuelType: FuelType | null;
    litersText: string;
    totalValueCents: number | null;
    odometerText: string;
    /** Horímetro do painel (h), no veículo L/h (F3 item 19). */
    hourMeterText: string;
    fullTank: boolean;
    paidBy: FuelPayer;
    stationName: string;
    photo: ReceiptPhoto | null;
    odometerPhoto: ReceiptPhoto | null;
}

export interface FuelEntryPayload {
    fuelType: FuelType;
    liters: number;
    totalValue: number;
    /** Um dos dois, pela unidade do veículo: o back recusa a medida da outra unidade. */
    odometerKm?: number;
    hourMeter?: number;
    fullTank: boolean;
    paidBy: FuelPayer;
    stationName?: string;
}

/**
 * Número digitado em pt-BR. Vírgula é o decimal e ponto é milhar ("1.234,56"). Sem vírgula, ponto seguido de
 * grupos de 3 dígitos é milhar ("1.000") e qualquer outro ponto é decimal ("45.5", teclado em inglês).
 */
export function parseDecimalBR(text: string): number | null {
    const t = text.trim();
    let normalized: string;
    if (/^\d{1,3}(\.\d{3})*,\d+$|^\d+,\d+$/.test(t)) normalized = t.replace(/\./g, '').replace(',', '.');
    else if (/^\d{1,3}(\.\d{3})+$/.test(t)) normalized = t.replace(/\./g, '');
    else if (/^\d+(\.\d+)?$/.test(t)) normalized = t;
    else return null;
    const n = Number(normalized);
    return Number.isFinite(n) ? n : null;
}

/** Odômetro do painel: km inteiro, com ou sem ponto de milhar ("48.210"). */
export function parseOdometer(text: string): number | null {
    const t = text.trim();
    if (!/^\d{1,3}(\.\d{3})*$|^\d+$/.test(t)) return null;
    return Number(t.replace(/\./g, ''));
}

/** Teto do horímetro no back (Decimal(10,1)). */
const MAX_HOUR_METER = 999_999.9;

/** Horímetro do painel em horas, até uma casa ("1010,5"); nulo se vazio, inválido, com duas casas ou acima do teto. */
export function parseHourMeter(text: string): number | null {
    if (text.trim() === '') return null;
    const n = parseDecimalBR(text);
    if (n === null || n < 0 || n > MAX_HOUR_METER) return null;
    return Math.abs(n * 10 - Math.round(n * 10)) < 1e-6 ? n : null;
}

/** Faixa de preço por litro (centavos) que um abastecimento plausível cobre; fora dela o app pede confirmação. */
export const PRICE_PER_LITER_MIN_CENTS = 300;
export const PRICE_PER_LITER_MAX_CENTS = 1200;

/** Preço por litro em centavos (arredondado), ou null sem litros válidos (>0) ou sem valor (>0). */
export function pricePerLiterCents(litersText: string, totalValueCents: number | null): number | null {
    const liters = parseDecimalBR(litersText);
    if (liters === null || liters <= 0 || totalValueCents === null || totalValueCents <= 0) return null;
    return Math.round(totalValueCents / liters);
}

export function isPricePerLiterPlausible(cents: number): boolean {
    return cents >= PRICE_PER_LITER_MIN_CENTS && cents <= PRICE_PER_LITER_MAX_CENTS;
}

/**
 * O que falta para enviar, um motivo por vez, na ordem da tela. As regras de valor (2× o tanque, tetos)
 * ficam no back, que responde em português; aqui só o que o formulário consegue saber sozinho.
 */
export function validateFuelForm(s: FuelFormState, efficiency: EfficiencyType = 'KM_L'): { payload: FuelEntryPayload | null; problem: string | null } {
    const porHora = efficiency === 'L_H';
    const fail = (problem: string) => ({ payload: null, problem });
    if (!s.fuelType) return fail('Escolha o combustível');
    const liters = parseDecimalBR(s.litersText);
    if (liters === null || liters <= 0) return fail('Informe os litros (ex.: 45,5)');
    if (s.totalValueCents === null || s.totalValueCents <= 0) return fail('Informe o valor total');
    // F3 item 19: no veículo L/h o painel mostra horas, não km.
    const measure = porHora ? parseHourMeter(s.hourMeterText) : parseOdometer(s.odometerText);
    if (measure === null) return fail(porHora ? 'Informe o horímetro do painel, em horas (ex.: 1010,5)' : 'Informe o odômetro do painel, em km');
    const station = s.stationName.trim();
    if (station.length > STATION_MAX) return fail(`O nome do posto tem no máximo ${STATION_MAX} caracteres`);
    if (!s.photo) return fail('Tire a foto da nota para enviar');
    if (!s.odometerPhoto) return fail(porHora ? 'Tire a foto do horímetro para enviar' : 'Tire a foto do odômetro para enviar');
    return {
        payload: {
            fuelType: s.fuelType,
            liters,
            totalValue: s.totalValueCents / 100,
            ...(porHora ? { hourMeter: measure } : { odometerKm: measure }),
            fullTank: s.fullTank,
            paidBy: s.paidBy,
            ...(station ? { stationName: station } : {}),
        },
        problem: null,
    };
}

/**
 * Multipart do POST /fuel-entries/me. O back converte com Number(): número vai com PONTO ("45,5" vira NaN e
 * dá 400) e boolean vai como "true"/"false". `coords` (F3 item 20): a posição do celular no envio; o par só vai
 * completo, e 0 é coordenada. Sem posição (GPS negado ou lento), o envio segue sem ela e vai `positionUnavailable`:
 * o painel distingue o GPS negado do app antigo, que não manda nenhum dos dois.
 */
export function buildFuelEntryFormData(
    p: FuelEntryPayload,
    receipt: { uri: string; name: string; type: string },
    odometerPhoto: { uri: string; name: string; type: string },
    idempotencyKey: string,
    coords?: { latitude: number; longitude: number },
    /** Instante do toque em Enviar (ISO): o lançamento guardado na fila entra com o horário real, não o da drenagem. */
    filledAt?: string,
): FormData {
    const fd = new FormData();
    fd.append('fuelType', p.fuelType);
    fd.append('liters', String(p.liters));
    fd.append('totalValue', p.totalValue.toFixed(2));
    if (p.odometerKm !== undefined) fd.append('odometerKm', String(p.odometerKm));
    if (p.hourMeter !== undefined) fd.append('hourMeter', String(p.hourMeter));
    if (coords && Number.isFinite(coords.latitude) && Number.isFinite(coords.longitude)) {
        fd.append('latitude', String(coords.latitude));
        fd.append('longitude', String(coords.longitude));
    } else {
        fd.append('positionUnavailable', 'true');
    }
    fd.append('fullTank', p.fullTank ? 'true' : 'false');
    fd.append('paidBy', p.paidBy);
    if (p.stationName) fd.append('stationName', p.stationName);
    fd.append('idempotencyKey', idempotencyKey);
    if (filledAt) fd.append('filledAt', filledAt);
    // @ts-expect-error: o FormData do React Native aceita { uri, name, type } como arquivo
    fd.append('receipt', receipt);
    // @ts-expect-error: idem
    fd.append('odometerPhoto', odometerPhoto);
    return fd;
}

/**
 * O lançamento devolvido difere do que acabou de ser enviado? Com a mesma chave de idempotência o back devolve o
 * lançamento da tentativa anterior, mesmo que o motorista tenha editado o formulário depois. Compara os campos
 * numéricos na precisão do banco, depois de Number(), porque o back pode serializar decimal como texto.
 */
export function entryDiffersFromPayload(
    entry: Pick<FuelEntry, 'totalValue' | 'liters' | 'paidBy' | 'odometerKm' | 'hourMeter'>,
    payload: Pick<FuelEntryPayload, 'totalValue' | 'liters' | 'paidBy' | 'odometerKm' | 'hourMeter'>,
): boolean {
    // Horímetro em Decimal(10,1): compara em décimos. Sem horímetro no payload, vale o odômetro.
    const medidaDifere = payload.hourMeter !== undefined
        ? entry.hourMeter == null || Math.round(Number(entry.hourMeter) * 10) !== Math.round(payload.hourMeter * 10)
        : entry.odometerKm === null || Number(entry.odometerKm) !== payload.odometerKm;
    return (
        // O back arredonda para a precisao do banco: valor Decimal(12,2) (o payload sai de centavos inteiros, entao centavos sao exatos);
        // litros Decimal(3) por tolerancia de meio milesimo, porque Math.round(x * 1000) erra quando o float cai abaixo de .5 (0.5005 * 1000 = 500.4999...).
        Math.round(Number(entry.totalValue) * 100) !== Math.round(payload.totalValue * 100) ||
        !(Math.abs(Number(entry.liters) - payload.liters) <= 0.0005 + 1e-9) ||
        entry.paidBy !== payload.paidBy ||
        medidaDifere
    );
}
