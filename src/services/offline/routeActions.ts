import type { QueryClient } from '@tanstack/react-query'
import { randomUUID } from 'expo-crypto'

import { getOutboxStore } from '@/services/outbox/getOutboxStore'
import { requestOutboxDrain } from '@/services/outbox/outboxEvents'
import { deleteOutboxFiles, persistOutboxFiles } from '@/services/outbox/outboxFiles'

import { trackPendingRouteAction, type RouteActionKind } from './localProjection'

export { ROUTE_ACTION_KINDS, applyLocalAction, isRouteActionKind } from './localProjection'
export type { RouteActionKind } from './localProjection'

/**
 * Campo do payload que recebe as chaves das fotos locais depois do upload: `photoProof` vira texto com vírgula
 * (conclusão, conferência) ou lista (insucesso), igual ao envio online; a assinatura é uma chave só.
 */
export type RouteActionFileField = 'photoProof' | 'customerSignature' | 'pickupCompletion.photoProof' | 'pickupCompletion.customerSignature'

export interface RouteActionInput {
  /**
   * O id do item (a chave de idempotência do back). Vem de quem já o mandou no envio online (`runOrQueue`), para os
   * dois caminhos levarem o mesmo; sem ele, um uuid novo.
   */
  id?: string
  kind: RouteActionKind
  routingId: string
  serviceId?: string
  /** `updatedAt` do pedido como o app o viu (o do cache): o back compara para achar conflito. */
  baseUpdatedAt?: string
  /** O MESMO corpo do endpoint online do tipo (sem as fotos locais, que vão em `localFiles`). */
  payload: Record<string, unknown>
  /** Fotos e assinaturas ainda no aparelho, na ordem em que foram tiradas. */
  localFiles?: { field: RouteActionFileField; uris: string[] }[]
  /**
   * A hora do fato: quando o motorista tocou. Quem chama a captura no toque, porque a ação pode chegar à fila só
   * depois de a chamada online cair por timeout (60 s) ou de subidas lentas. Sem ela, vale a hora de enfileirar.
   */
  occurredAt?: string
}

/** O que vai no JSON da fila. `localFiles` já aponta para as cópias duráveis (`OutboxItem.files`, na mesma ordem). */
export interface RouteActionOutboxPayload {
  occurredAt: string
  routingId: string
  serviceId?: string
  baseUpdatedAt?: string
  payload: Record<string, unknown>
  localFiles?: { field: RouteActionFileField; uris: string[] }[]
}

/**
 * Guarda a ação na fila com o id de quem chama ou um novo (a chave de idempotência do back) e a hora do fato (a do toque, ou a de agora),
 * copia as fotos para um lugar durável e projeta a ação no cache para o wizard seguir. Rejeita se não conseguir
 * guardar (disco cheio): nada fica projetado e quem chama mantém a tela.
 */
export async function enqueueRouteAction(qc: QueryClient, input: RouteActionInput, owner: string): Promise<void> {
  const id = input.id ?? randomUUID()
  const occurredAt = input.occurredAt ?? new Date().toISOString()
  const groups = (input.localFiles ?? []).filter(g => g.uris.length > 0)
  const allUris = groups.flatMap(g => g.uris)

  try {
    const files = allUris.length > 0 ? await persistOutboxFiles(id, allUris) : []
    let next = 0
    const localFiles = groups.map(g => ({ field: g.field, uris: g.uris.map(() => files[next++]) }))
    const payload: RouteActionOutboxPayload = {
      occurredAt,
      routingId: input.routingId,
      ...(input.serviceId ? { serviceId: input.serviceId } : {}),
      ...(input.baseUpdatedAt ? { baseUpdatedAt: input.baseUpdatedAt } : {}),
      payload: input.payload,
      ...(localFiles.length > 0 ? { localFiles } : {}),
    }
    await getOutboxStore().enqueue({ id, kind: input.kind, owner, payload, files })
  } catch (e) {
    await deleteOutboxFiles(id).catch(() => undefined)
    throw e
  }

  trackPendingRouteAction(qc, id, { kind: input.kind, routingId: input.routingId, serviceId: input.serviceId })
  // No timeout a rede não muda de estado: sem este pedido a ação esperaria o app ir e voltar do fundo.
  requestOutboxDrain()
}
