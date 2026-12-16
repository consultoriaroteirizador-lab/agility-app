import { useEffect } from 'react'

import { useQueryClient } from '@tanstack/react-query'

import { useOutboxOwner } from '@/services/outbox/useOutboxSync'

import { watchPendingRouteActions } from './localProjection'
import { registerRouteActionHandlers } from './routeActionHandlers'

/**
 * Registra o envio das ações da rota e reaplica no cache as que ainda estão na fila do dono atual. Montar ANTES
 * de `useOutboxSync` no mesmo componente: os efeitos rodam na ordem dos hooks, então o handler existe quando a
 * primeira drenagem começa.
 */
export function useRouteActionOutbox(): void {
  const queryClient = useQueryClient()
  const owner = useOutboxOwner()

  useEffect(() => {
    registerRouteActionHandlers(queryClient)
  }, [queryClient])

  useEffect(() => {
    if (!owner) return
    return watchPendingRouteActions(queryClient, owner)
  }, [queryClient, owner])
}
