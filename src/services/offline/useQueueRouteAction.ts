import { useCallback } from 'react'

import { useQueryClient, type QueryClient } from '@tanstack/react-query'

import { KEY_SERVICES } from '@/domain/queryKeys'
import { useOutboxOwner } from '@/services/outbox/useOutboxSync'

import { enqueueRouteAction, type RouteActionInput } from './routeActions'

/** Sem dono não há fila: só acontece com a sessão caída, e aí quem chama mostra o erro de sempre. */
export const SEM_SESSAO_PARA_FILA = 'Não foi possível guardar no aparelho. Entre de novo no app.'

type UpdatedAt = { id?: string; updatedAt?: string | Date | null }

function toIso(value: string | Date | null | undefined): string | undefined {
  if (!value) return undefined
  return value instanceof Date ? value.toISOString() : value
}

/**
 * O `updatedAt` do pedido como o motorista o viu: o da parada em cache (`['services', id]`) ou, sem ele, o da lista
 * de paradas da rota. É o que o back compara para saber se a central mexeu no pedido depois.
 */
export function updatedAtVisto(qc: QueryClient, serviceId: string, routingId: string): string | undefined {
  const one = qc.getQueryData<{ result?: UpdatedAt | null }>([KEY_SERVICES, serviceId])?.result
  if (one?.id === serviceId && one.updatedAt) return toIso(one.updatedAt)
  const list = qc.getQueryData<{ result?: UpdatedAt[] | null }>([KEY_SERVICES, 'routing', routingId])?.result
  const fromList = Array.isArray(list) ? list.find(s => s?.id === serviceId) : undefined
  return toIso(fromList?.updatedAt)
}

/**
 * Guarda uma ação da rota na fila do motorista da sessão. Nas ações de uma parada, preenche o `baseUpdatedAt` com o
 * `updatedAt` visto (quando quem chama não passa um). Rejeita sem sessão ou se não conseguir gravar.
 */
export function useQueueRouteAction(): (input: RouteActionInput) => Promise<void> {
  const qc = useQueryClient()
  const owner = useOutboxOwner()
  return useCallback(
    async (input: RouteActionInput) => {
      if (!owner) throw new Error(SEM_SESSAO_PARA_FILA)
      const baseUpdatedAt =
        input.baseUpdatedAt ?? (input.serviceId ? updatedAtVisto(qc, input.serviceId, input.routingId) : undefined)
      await enqueueRouteAction(qc, { ...input, ...(baseUpdatedAt ? { baseUpdatedAt } : {}) }, owner)
    },
    [qc, owner],
  )
}
