import { deleteOutboxFiles, getOutboxStore } from '@/services/outbox';
import type { OutboxItem } from '@/services/outbox';

import { FUEL_LABEL } from './fuelEntryDisplay';
import type { FuelEntryPayload } from './fuelEntryForm';

/** O que a tela mostra de um lançamento ainda na fila. `detail` é null quando o payload guardado não tem o formato esperado. */
export interface PendingFuelEntry {
    id: string;
    failed: boolean;
    lastError: string | null;
    detail: {
        fuelType: FuelEntryPayload['fuelType'];
        liters: number;
        totalValue: number;
        filledAt: string;
    } | null;
}

function readDetail(raw: unknown): PendingFuelEntry['detail'] {
    if (!raw || typeof raw !== 'object') return null;
    const { payload, filledAt } = raw as { payload?: Partial<FuelEntryPayload> | null; filledAt?: unknown };
    if (!payload || typeof payload !== 'object' || typeof filledAt !== 'string') return null;
    const { fuelType, liters, totalValue } = payload;
    // Não `Object.hasOwn`: o Hermes do RN 0.81 não tem, e isto roda no render do histórico.
    if (!fuelType || !Object.prototype.hasOwnProperty.call(FUEL_LABEL, fuelType)) return null;
    if (typeof liters !== 'number' || typeof totalValue !== 'number') return null;
    return { fuelType, liters, totalValue, filledAt };
}

/**
 * Lê o payload guardado por `enqueueFuelEntry` num ponto só. Linha com dado ruim (formato antigo, nulo) não
 * derruba a tela: volta sem detalhe, e o motorista ainda pode descartá-la.
 */
export function toPendingFuelEntry(item: OutboxItem): PendingFuelEntry {
    return { id: item.id, failed: item.status === 'FAILED', lastError: item.lastError, detail: readDetail(item.payload) };
}

/**
 * Descarta o lançamento: a linha da fila e as cópias das fotos. Falha ao apagar a linha sobe (nada mudou, o
 * motorista pode tentar de novo); falha ao apagar as fotos depois disso é engolida, a linha já saiu.
 */
export async function discardPendingFuelEntry(id: string): Promise<void> {
    await getOutboxStore().discard(id);
    try {
        await deleteOutboxFiles(id);
    } catch (e) {
        if (__DEV__) console.warn('Fotos do lançamento descartado não foram apagadas', id, e);
    }
}
