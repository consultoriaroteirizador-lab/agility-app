import { useQueryClient } from '@tanstack/react-query'

import { BaseResponse, MutationOptions, useMutationService } from '@/api'
import type { ServiceResponse } from '@/domain/agility/service/dto'
import { ServiceStatus } from '@/domain/agility/service/dto/types'
import { KEY_SERVICES, routeStopChangedKeys } from '@/domain/queryKeys'
import type { Id } from '@/types/base'

import { routingService } from '../routingService'

interface ReopenStopParams { routingId: Id; serviceId: Id }
export interface ReopenStopResult { routingId: string; serviceId: string }

/** A parada reaberta, como o back a deixa: pendente (ASSIGNED), com os booleanos de status coerentes. */
function marcarReaberta(old: BaseResponse<ServiceResponse> | undefined): BaseResponse<ServiceResponse> | undefined {
    if (!old?.result) return old
    return {
        ...old,
        result: {
            ...old.result,
            status: ServiceStatus.ASSIGNED,
            isAssigned: true,
            isFailed: false,
            isCompleted: false,
            isInProgress: false,
            isInAttendance: false,
        },
    }
}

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
            // A tela da parada lê `['services', serviceId]`. Só invalidar deixava "Parada não realizada" e o botão de
            // reabrir de volta na tela até o GET da parada voltar (segundos no dev). O servidor já confirmou: a parada
            // voltou pendente (ASSIGNED). O refetch abaixo traz o resto (posição na rota etc.).
            if (serviceId) {
                queryClient.setQueryData<BaseResponse<ServiceResponse>>([KEY_SERVICES, serviceId], marcarReaberta)
            }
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
