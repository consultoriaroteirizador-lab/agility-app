import type { OutboxStore } from './outboxTypes'
import { createSqliteOutboxStore } from './sqliteOutboxStore'

let store: OutboxStore | null = null

/** Nativo: SQLite 'agility-outbox.db'. A web usa getOutboxStore.web.ts (Metro escolhe por plataforma). */
export function getOutboxStore(): OutboxStore {
  if (!store) store = createSqliteOutboxStore()
  return store
}
