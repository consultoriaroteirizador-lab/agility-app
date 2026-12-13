import { useQueryClient } from '@tanstack/react-query'

import { BaseResponse, MutationOptions, useMutationService } from '@/api'
import { routeStopChangedKeys } from '@/domain/queryKeys'
import type { Id } from '@/types/base'

import { routingService } from '../routingService'

interface ReopenStopParams { routingId: Id; serviceId: Id }
export interface ReopenStopResult { routingId: string; serviceId: string }

/**
 * Reabre a parada com insucesso no fim da rota em andamento (F6, item 22). O back recusa com 409 e `message` legível
 * quando a mercadoria já voltou ao CD, a rota não está em andamento ou a parada já foi reaberta uma vez.
 */
export function useReopenStop(options?: MutationOptions<BaseResponse<ReopenStopResult>>) {
    const queryClient = useQueryClient()

    const mutation = useMutationService<ReopenStopResult, ReopenStopParams>({
        action: (p: ReopenStopParams) => routingService.reopenStop(p.routingId, p.serviceId),
        onSuccess: async (data) => {
            // A parada muda de status e de posição: lista da rota, mapa e "não entregues" refazem.
            const { routingId, serviceId } = data.result ?? ({} as Partial<ReopenStopResult>)
            if (routingId) {
                for (const queryKey of routeStopChangedKeys(routingId, serviceId)) {
                    void queryClient.invalidateQueries({ queryKey })
                }
            }
            await options?.onSuccess?.(data)
        },
        onError: options?.onError,
    })

    return {
        isLoading: mutation.isLoading,
        reopenStop: (variables: ReopenStopParams) => mutation.mutate(variables),
    }
}
