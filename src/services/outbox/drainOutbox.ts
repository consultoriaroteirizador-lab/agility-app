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
const inFlight = new Map<string, { promise: Promise<DrainResult>; isCurrent: () => boolean }>()

async function run(owner: string, store: OutboxStore, isCurrent: () => boolean): Promise<DrainResult> {
  const result: DrainResult = { sent: 0, failed: 0, stoppedOnNetwork: false }
  const items = await store.list(owner)

  for (const item of items) {
    // O handler usa o axios compartilhado (token atual): se o dono mudou, não enviar item do anterior.
    if (!isCurrent()) break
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

export interface DrainOptions {
  /** Consultado antes de cada envio; false interrompe a drenagem sem tocar nos itens restantes. */
  isCurrent?: () => boolean
}

export function drainOutbox(
  owner: string,
  store: OutboxStore = getOutboxStore(),
  opts: DrainOptions = {},
): Promise<DrainResult> {
  const isCurrent = opts.isCurrent ?? (() => true)
  const running = inFlight.get(owner)
  // Drenagem em curso e ainda válida: compartilha. Se já foi cancelada (logout/unmount), ela vai parar
  // sozinha após o envio em voo; a nova encadeia depois dela para nunca haver dois envios do mesmo dono ao mesmo tempo.
  if (running && running.isCurrent()) return running.promise
  const previous = running?.promise.catch(() => undefined) ?? Promise.resolve()
  const promise: Promise<DrainResult> = previous
    .then(() => run(owner, store, isCurrent))
    .finally(() => {
      if (inFlight.get(owner)?.promise === promise) inFlight.delete(owner)
    })
  inFlight.set(owner, { promise, isCurrent })
  return promise
}
