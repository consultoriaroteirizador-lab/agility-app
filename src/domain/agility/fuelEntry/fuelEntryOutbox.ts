import type { QueryClient } from '@tanstack/react-query';

import { KEY_FUEL_ENTRIES } from '@/domain/queryKeys';
import { deleteOutboxFiles, getOutboxStore, persistOutboxFiles, registerOutboxHandler, requestOutboxDrain } from '@/services/outbox';
import type { OutboxItem } from '@/services/outbox';

import { fuelEntryAPI, type FuelEntrySendInput } from './fuelEntryAPI';
import { fuelEntryErrorMessage } from './fuelEntryDisplay';

/** O que vai no JSON da fila; as fotos vão em `OutboxItem.files` (cópias duráveis), na ordem [nota, odômetro]. */
type FuelEntryOutboxPayload = Pick<FuelEntrySendInput, 'payload' | 'idempotencyKey' | 'filledAt' | 'coords'>;

/**
 * Guarda o lançamento na fila com o id = chave de idempotência: o envio direto que falhou e o da fila são o mesmo
 * lançamento para o back. Rejeita se não conseguir guardar (disco cheio): quem chama mantém o formulário.
 */
export async function enqueueFuelEntry(input: FuelEntrySendInput, owner: string): Promise<void> {
    const payload: FuelEntryOutboxPayload = {
        payload: input.payload,
        idempotencyKey: input.idempotencyKey,
        filledAt: input.filledAt,
        coords: input.coords,
    };
    try {
        // Dentro do try: se a segunda cópia falhar, a primeira (`outbox/<chave>/0.jpg`) não fica órfã no disco.
        const files = await persistOutboxFiles(input.idempotencyKey, [input.receiptUri, input.odometerUri]);
        await getOutboxStore().enqueue({ id: input.idempotencyKey, kind: 'FUEL_ENTRY', owner, payload, files });
    } catch (e) {
        await deleteOutboxFiles(input.idempotencyKey).catch(() => undefined);
        throw e;
    }
    // No timeout a rede não muda de estado: sem este pedido o lançamento esperaria o app ir e voltar do fundo.
    requestOutboxDrain();
}

function toSendInput(item: OutboxItem): FuelEntrySendInput {
    const saved = item.payload as FuelEntryOutboxPayload;
    return {
        payload: saved.payload,
        receiptUri: item.files[0],
        odometerUri: item.files[1],
        idempotencyKey: saved.idempotencyKey,
        filledAt: saved.filledAt,
        coords: saved.coords,
    };
}

/**
 * Quem drena a fila chama o mesmo `send` da tela; o erro sobe para o dreno decidir entre tentar de novo e falhar.
 * Na recusa, o histórico mostra o mesmo texto que o formulário mostraria (a frase de cada campo de um 400).
 */
export function registerFuelEntryOutboxHandler(queryClient: QueryClient): void {
    registerOutboxHandler(
        'FUEL_ENTRY',
        async (item) => {
            await fuelEntryAPI.send(toSendInput(item));
            void queryClient.invalidateQueries({ queryKey: [KEY_FUEL_ENTRIES] });
        },
        { failureMessage: fuelEntryErrorMessage },
    );
}
