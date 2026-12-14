import { notifyOutboxChanged } from './outboxEvents'
import type { OutboxItem, OutboxStore } from './outboxTypes'

export function createMemoryOutboxStore(): OutboxStore {
  const items = new Map<string, OutboxItem>()

  return {
    async enqueue(item) {
      if (items.has(item.id)) return
      items.set(item.id, {
        ...item,
        status: 'PENDING',
        attempts: 0,
        lastError: null,
        createdAt: Date.now(),
      })
      notifyOutboxChanged()
    },
    async list(owner) {
      // Map preserva a inserção e sort é estável: empates de ms mantêm a ordem
      return [...items.values()]
        .filter(i => i.owner === owner)
        .sort((a, b) => a.createdAt - b.createdAt)
        .map(i => ({ ...i }))
    },
    async markSent(id) {
      if (items.delete(id)) notifyOutboxChanged()
    },
    async markFailed(id, message) {
      const item = items.get(id)
      if (!item) return
      items.set(id, { ...item, status: 'FAILED', lastError: message })
      notifyOutboxChanged()
    },
    async bumpAttempt(id, message) {
      const item = items.get(id)
      if (!item) return
      items.set(id, { ...item, attempts: item.attempts + 1, lastError: message })
      notifyOutboxChanged()
    },
    async discard(id) {
      if (items.delete(id)) notifyOutboxChanged()
    },
  }
}
