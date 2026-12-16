import { addSyncNotice } from './syncNoticesStorage'

/** O `service_updated` do /monitoring; `message` só vem quando a central revisou a parada ("A central revisou a parada <código>: <resultado>."). */
export interface ServiceUpdatedPayload {
  id?: string
  routingId?: string
  message?: string
}

/**
 * Guarda o aviso da central para o motorista ler depois (o toast some). Sem `message`, `routingId` ou dono,
 * não há o que guardar. Devolve se havia aviso, para quem chama mostrar o toast.
 */
export async function recordCentralReview(owner: string | null, data: ServiceUpdatedPayload | undefined): Promise<boolean> {
  if (!data?.message) return false
  if (owner && data.routingId) {
    await addSyncNotice(owner, {
      id: `${data.id ?? 'rota'}:REVIEW:${Date.now()}`,
      kind: 'RESOLVED',
      serviceId: data.id ?? null,
      routingId: data.routingId,
      message: data.message,
      createdAt: Date.now(),
    })
  }
  return true
}
