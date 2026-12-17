import { useQuery } from '@tanstack/react-query'

import { KEY_ROUTINGS, MY_ACTIVE_ROUTINGS_KEY } from '@/domain/queryKeys'
import { logDeFalha } from '@/services/network/logDeFalha'
import { tentarDeNovoSeCaiuARede } from '@/services/network/queryRetry'

import type { ListRoutingsRequest } from '../dto'
import { RoutingStatus } from '../dto/types'
import { routingService } from '../routingService'

/**
 * O que o motorista tem para rodar. A home, o rastreamento e a trava de "uma rota em andamento por vez"
 * só precisam disto; a lista inteira (canceladas e concluídas, centenas de rotas) é assunto do Histórico.
 */
export const ACTIVE_ROUTING_STATUSES: readonly RoutingStatus[] = [RoutingStatus.ASSIGNED, RoutingStatus.IN_PROGRESS]

export function findMyActiveRoutings() {
    return routingService.findMyRoutings({ statuses: [...ACTIVE_ROUTING_STATUSES] })
}

/** Lista completa do motorista (todas as situações). Só o Histórico deve usar: é a busca pesada. */
export function useFindMyRoutings(params?: ListRoutingsRequest) {
    return useMyRoutingsQuery([KEY_ROUTINGS, 'my-routings', params?.status], () => routingService.findMyRoutings(params))
}

/** Rotas atribuídas e em andamento do motorista. */
export function useFindMyActiveRoutings() {
    return useMyRoutingsQuery(MY_ACTIVE_ROUTINGS_KEY, findMyActiveRoutings)
}

function useMyRoutingsQuery(
    queryKey: readonly unknown[],
    fetchRoutings: () => ReturnType<typeof routingService.findMyRoutings>,
) {
    const { data, dataUpdatedAt, isLoading, isError, error, refetch, isRefetching } = useQuery({
        queryKey,
        queryFn: async () => {
            try {
                return await fetchRoutings();
            } catch (err) {
                if (__DEV__) logDeFalha('[useFindMyRoutings] Erro ao buscar rotas:', err);
                throw err;
            }
        },
        retry: tentarDeNovoSeCaiuARede,
    })

    const routings = Array.isArray(data?.result) ? (data?.result ?? []) : [];

    return {
        routings,
        isLoading,
        isError,
        error,
        refetch,
        isRefetching,
        response: data,
        /** Hora da última busca que deu certo (muda a cada busca, mesmo com a lista igual). */
        dataUpdatedAt,
    }
}
