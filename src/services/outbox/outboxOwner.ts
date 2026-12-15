/** Dono dos itens da fila: o mesmo motorista no mesmo tenant. Um só formato para a fila, o dreno e os espelhos. */
export function outboxOwner(tenantId?: string | null, userId?: string | null): string | null {
  return tenantId && userId ? `${tenantId}:${userId}` : null
}
