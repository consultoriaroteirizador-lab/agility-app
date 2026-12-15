import { createMemoryOutboxStore } from './memoryOutboxStore'
import type { OutboxStore } from './outboxTypes'

let store: OutboxStore | null = null

/** Web: fila em memória. Este arquivo nunca referencia o SQLite, para o bundle web não puxar o expo-sqlite (wasm). */
export function getOutboxStore(): OutboxStore {
  if (!store) store = createMemoryOutboxStore()
  return store
}
