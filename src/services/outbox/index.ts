import { Platform } from 'react-native'

import { createMemoryOutboxStore } from './memoryOutboxStore'
import type { OutboxStore } from './outboxTypes'
import { createSqliteOutboxStore } from './sqliteOutboxStore'

export type { OutboxItem, OutboxKind, OutboxStatus, OutboxStore } from './outboxTypes'
export { subscribeOutbox } from './outboxEvents'
export { deleteOutboxFiles, persistOutboxFiles } from './outboxFiles'

let store: OutboxStore | null = null

/** web → memória; nativo → SQLite 'agility-outbox.db' (o módulo nativo só carrega no primeiro uso). */
export function getOutboxStore(): OutboxStore {
  if (!store) {
    store = Platform.OS === 'web' ? createMemoryOutboxStore() : createSqliteOutboxStore()
  }
  return store
}
