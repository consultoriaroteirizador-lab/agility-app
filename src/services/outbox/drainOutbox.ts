import { erroTransitorio, mensagemDaApi } from '@/api/apiErrorMessage'

import { getOutboxStore } from './getOutboxStore'
import { deleteOutboxFiles } from './outboxFiles'
import type { OutboxItem, OutboxKind, OutboxStore } from './outboxTypes'

export type OutboxHandler = (item: OutboxItem) => Promise<void>

export interface DrainResult {
  sent: number
  failed: number
  stoppedOnNetwork: boolean
}

const handlers = new Map<OutboxKind, OutboxHandler>()

export function registerOutboxHandler(kind: OutboxKind, handler: OutboxHandler): void {
  handlers.set(kind, handler)
}

// Uma drenagem por dono: dois donos nunca disputam o mesmo item, e a segunda chamada
// do mesmo dono reaproveita a promise em curso em vez de reenviar o que já está no ar.
const inFlight = new Map<string, Promise<DrainResult>>()

async function run(owner: string, store: OutboxStore): Promise<DrainResult> {
  const result: DrainResult = { sent: 0, failed: 0, stoppedOnNetwork: false }
  const items = await store.list(owner)

  for (const item of items) {
    if (item.status !== 'PENDING') continue
    const handler = handlers.get(item.kind)
    // Sem handler o item não é descartado nem marcado: continua PENDING até alguém registrar.
    if (!handler) continue

    try {
      await handler(item)
    } catch (e) {
      if (erroTransitorio(e)) {
        await store.bumpAttempt(item.id, mensagemDaApi(e, 'Sem conexão.'))
        result.stoppedOnNetwork = true
        break
      }
      await store.markFailed(item.id, mensagemDaApi(e, 'Não foi possível enviar.'))
      result.failed++
      continue
    }
    await store.markSent(item.id)
    await deleteOutboxFiles(item.id).catch(() => undefined)
    result.sent++
  }
  return result
}

export function drainOutbox(owner: string, store: OutboxStore = getOutboxStore()): Promise<DrainResult> {
  const running = inFlight.get(owner)
  if (running) return running
  const promise = run(owner, store).finally(() => inFlight.delete(owner))
  inFlight.set(owner, promise)
  return promise
}
