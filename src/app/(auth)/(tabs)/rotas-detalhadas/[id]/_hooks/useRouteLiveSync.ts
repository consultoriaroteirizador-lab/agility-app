/**
 * useRouteLiveSync — mantém a tela de detalhes da rota sincronizada ao vivo.
 *
 * Ouve os eventos do namespace /monitoring (routing_updated / service_updated)
 * e invalida as queries de routing/services, inclusive a parada aberta (`routeLiveSyncKeys`),
 * para refletir imediatamente uma re-projeção de ETA por atraso (ou replan) sem
 * pull-to-refresh. Filtra pelo routingId corrente quando o payload traz o id.
 */

import { useCallback, useEffect } from 'react'

import { useQueryClient } from '@tanstack/react-query'

import { useTrackingWebSocket } from '@/domain/agility/tracking/useCase/useTrackingWebSocket'
import { routeLiveSyncKeys } from '@/domain/queryKeys'
import { useToastService } from '@/services/Toast/useToast'

export function useRouteLiveSync(routeId: string | undefined) {
    const queryClient = useQueryClient()
    const { showToast } = useToastService()

    const invalidate = useCallback(() => {
        if (!routeId) return
        for (const queryKey of routeLiveSyncKeys(routeId)) {
            void queryClient.invalidateQueries({ queryKey })
        }
    }, [queryClient, routeId])

    const { connect, disconnect } = useTrackingWebSocket({
        onRoutingUpdated: (data) => {
            if (!data?.id || data.id === routeId) invalidate()
        },
        onServiceUpdated: (data) => {
            if (data?.routingId && data.routingId !== routeId) return
            // A central revisou a parada (ação feita sem internet): o back manda a frase pronta.
            if (data?.message) showToast({ message: data.message })
            invalidate()
        },
        // Evento emitido com o socket fora não volta: recarrega ao reconectar. Na
        // derrubada por token vencido, o refetch REST é o que renova o token.
        onReconnect: invalidate,
        onServerDisconnect: invalidate,
    })

    useEffect(() => {
        if (!routeId) return
        connect()
        return () => disconnect()
    }, [routeId, connect, disconnect])
}
