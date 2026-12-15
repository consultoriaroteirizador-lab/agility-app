import { apiAgility } from '@/api/apiConfig';
import type { PagedResponse } from '@/domain/hooks/pagination';

import type { FuelEntry, FuelEntryContext } from './dto/types';
import { buildFuelEntryFormData, type FuelEntryPayload } from './fuelEntryForm';

const BASE_URL = '/fuel-entries/me';

/** O ResponseInterceptor global envelopa tudo em { success, message, result, error }. */
function unwrap<T>(body: any): T {
    if (body && typeof body === 'object' && 'result' in body) return body.result as T;
    return body as T;
}

/** Fotos já comprimidas (a tela comprime antes, para o que vai à fila ser o mesmo que iria ao back). */
export interface FuelEntrySendInput {
    payload: FuelEntryPayload;
    receiptUri: string;
    odometerUri: string;
    idempotencyKey: string;
    /** ISO do toque em Enviar; o back aceita até 7 dias atrás. */
    filledAt: string;
    coords?: { latitude: number; longitude: number };
}

export const fuelEntryAPI = {
    async getContext(): Promise<FuelEntryContext> {
        const response = await apiAgility.get(`${BASE_URL}/context`);
        return unwrap<FuelEntryContext>(response.data);
    },

    /** Um request só, com a nota e a foto do odômetro: o back grava as fotos apenas se o lançamento passar na validação. */
    async send(input: FuelEntrySendInput): Promise<FuelEntry> {
        const formData = buildFuelEntryFormData(
            input.payload,
            { uri: input.receiptUri, name: `nota_${Date.now()}.jpg`, type: 'image/jpeg' },
            { uri: input.odometerUri, name: `odometro_${Date.now()}.jpg`, type: 'image/jpeg' },
            input.idempotencyKey,
            input.coords,
            input.filledAt,
        );
        const response = await apiAgility.post(BASE_URL, formData, { headers: { 'Content-Type': 'multipart/form-data' } });
        return unwrap<FuelEntry>(response.data);
    },

    /** O back devolve { data, total }; o app pagina por { data, meta: { page, totalPages } }. */
    async listMine(page: number, limit: number): Promise<PagedResponse<FuelEntry>> {
        const response = await apiAgility.get(BASE_URL, { params: { page, limit } });
        const { data, total } = unwrap<{ data: FuelEntry[]; total: number }>(response.data);
        return { data, meta: { page, totalPages: Math.max(1, Math.ceil(total / limit)), limit, total } };
    },
};
