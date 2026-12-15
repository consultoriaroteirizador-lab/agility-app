import { deleteOutboxFiles, getOutboxStore } from '@/services/outbox';
import type { OutboxItem } from '@/services/outbox';

import type { FuelEntryPayload } from './fuelEntryForm';

/** O que a tela mostra de um lançamento ainda na fila. */
export interface PendingFuelEntry {
    id: string;
    failed: boolean;
    lastError: string | null;
    fuelType: FuelEntryPayload['fuelType'];
    liters: number;
    totalValue: number;
    filledAt: string;
}

/** Lê o payload guardado por `enqueueFuelEntry` num ponto só, em vez de espalhar casts de `unknown` pelo JSX. */
export function toPendingFuelEntry(item: OutboxItem): PendingFuelEntry {
    const saved = item.payload as { payload: FuelEntryPayload; filledAt: string };
    return {
        id: item.id,
        failed: item.status === 'FAILED',
        lastError: item.lastError,
        fuelType: saved.payload.fuelType,
        liters: saved.payload.liters,
        totalValue: saved.payload.totalValue,
        filledAt: saved.filledAt,
    };
}

/** Descarta o lançamento que o back recusou: a linha da fila e as cópias das fotos. */
export async function discardPendingFuelEntry(id: string): Promise<void> {
    await getOutboxStore().discard(id);
    await deleteOutboxFiles(id);
}
