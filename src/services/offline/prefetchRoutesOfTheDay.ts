import { onlineManager, type QueryClient } from '@tanstack/react-query'

import type { RoutingResponse } from '@/domain/agility/routing/dto'
import { RoutingStatus } from '@/domain/agility/routing/dto/types'
import { parseCalendarDay } from '@/functions/dateFunctions'

import { prefetchRouteForOffline, prefetchSharedForOffline } from './prefetchRouteForOffline'

export type RouteOfTheDay = Pick<RoutingResponse, 'id' | 'status' | 'date' | 'updatedAt'> &
  Partial<Pick<RoutingResponse, 'plannedStartAt' | 'startedAt'>>

/** A mesma rota, sem mudança no servidor, não é baixada de novo antes disto. */
export const REPREFETCH_MS = 10 * 60_000

/** Dia-calendário LOCAL em que a rota começa (mesma cascata da ordem da lista: saída real, planejada, dia). */
function startDay(route: RouteOfTheDay): Date | null {
  const instant = route.startedAt ?? route.plannedStartAt
  if (instant) {
    const d = new Date(instant)
    if (!Number.isNaN(d.getTime())) return new Date(d.getFullYear(), d.getMonth(), d.getDate())
  }
  // `date` é dia-calendário gravado como meia-noite UTC: lido como instante, voltaria um dia em UTC-3.
  return parseCalendarDay(route.date)
}

/**
 * As rotas que o motorista pode precisar abrir sem rede hoje: a que está em andamento e as atribuídas que
 * começam hoje ou já deviam ter começado (atrasadas). Rota de outro dia fica de fora: a lista pode ter vários dias.
 * Em andamento primeiro, depois na ordem da lista.
 */
export function routesToKeepOffline(routes: readonly RouteOfTheDay[], now: Date = new Date()): string[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const inProgress = routes.filter(r => r.status === RoutingStatus.IN_PROGRESS)
  const assigned = routes.filter(r => {
    if (r.status !== RoutingStatus.ASSIGNED) return false
    const day = startDay(r)
    return !!day && day.getTime() <= today
  })
  return [...inProgress, ...assigned].map(r => r.id).filter((id): id is string => !!id)
}

const lastPrefetch = new Map<string, { at: number; version: string }>()

/** Só para testes: esquece o que já foi baixado. */
export function resetRoutesOfTheDayPrefetch(): void {
  lastPrefetch.clear()
}

/**
 * Guarda no aparelho, em segundo plano, as rotas do dia (ver [routesToKeepOffline]) sem o motorista abrir cada
 * uma: ele termina uma rota sem sinal e ainda consegue abrir e começar a próxima. Uma rota por vez (cada uma já
 * busca 4 em paralelo). A mesma rota sem mudança (`updatedAt`) não é baixada de novo antes de [REPREFETCH_MS].
 * O que não depende da rota (lista, motivos, motorista, abastecimento) sai uma vez antes delas, não uma por rota.
 * Sem rede não faz nada; erro de uma rota não impede as outras.
 */
export async function prefetchRoutesOfTheDay(
  qc: QueryClient,
  routes: readonly RouteOfTheDay[],
  options?: { owner?: string | null; now?: Date },
): Promise<void> {
  const now = options?.now ?? new Date()
  const byId = new Map(routes.map(r => [r.id, r]))
  const versionOf = (id: string) => `${byId.get(id)?.status}|${byId.get(id)?.updatedAt ?? ''}`
  const pending = routesToKeepOffline(routes, now).filter(id => {
    const last = lastPrefetch.get(id)
    return !(last && last.version === versionOf(id) && now.getTime() - last.at < REPREFETCH_MS)
  })
  if (pending.length === 0 || !onlineManager.isOnline()) return
  await prefetchSharedForOffline(qc, { owner: options?.owner }).catch(() => undefined)
  for (const id of pending) {
    if (!onlineManager.isOnline()) return
    const version = versionOf(id)
    try {
      await prefetchRouteForOffline(qc, id, { owner: options?.owner, skipShared: true })
      lastPrefetch.set(id, { at: now.getTime(), version })
    } catch {
      // best-effort: a rota que falhou é tentada de novo na próxima atualização da lista
    }
  }
}
