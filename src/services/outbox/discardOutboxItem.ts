import { getOutboxStore } from './getOutboxStore'
import { deleteOutboxFiles } from './outboxFiles'
import type { OutboxStore } from './outboxTypes'

/**
 * Descarta um item da fila, de qualquer tipo (abastecimento, ação da rota): a linha e as cópias das fotos. Falha ao
 * apagar a linha sobe (nada mudou, o motorista pode tentar de novo); falha ao apagar as fotos depois disso é
 * engolida, a linha já saiu.
 */
export async function discardOutboxItem(id: string, store: OutboxStore = getOutboxStore()): Promise<void> {
  await store.discard(id)
  try {
    await deleteOutboxFiles(id)
  } catch (e) {
    if (__DEV__) console.warn('Fotos do item descartado da fila não foram apagadas', id, e)
  }
}
