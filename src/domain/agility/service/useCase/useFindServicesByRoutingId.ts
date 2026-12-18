import { useEffect } from 'react'

import { onlineManager, useQuery, useQueryClient } from '@tanstack/react-query'

import { orderOccurrenceReasonService } from '@/domain/agility/order-occurrence-reason/orderOccurrenceReasonService'
import { KEY_OCCURRENCE_REASONS, KEY_SERVICES } from '@/domain/queryKeys'
import { tentarDeNovoSeCaiuARede } from '@/services/network/queryRetry'
import { saveOccurrenceReasonsMirror } from '@/services/storage/occurrenceReasonsStorage'
import { clearStaleParadaDrafts } from '@/services/storage/paradaDraftStorage'

import { serviceService } from '../serviceService'

/** Validade do aquecimento dos motivos: a tela de insucesso relê a lista ao abrir (`useFindOccurrenceReasons`). */
const REASONS_WARM_FRESH_MS = 5 * 60_000

export function useFindServicesByRoutingId(
    routingId: string | undefined,
    options?: { refetchIntervalMs?: number },
) {
    const queryClient = useQueryClient()
    const { data, isLoading, isError, refetch, isRefetching } = useQuery({
        queryKey: [KEY_SERVICES, 'routing', routingId],
        queryFn: () => serviceService.findByRoutingId(routingId!),
        enabled: !!routingId,
        retry: tentarDeNovoSeCaiuARede,
        // Fallback de polling enquanto a rota está em execução — cobre eventual
        // queda do socket /monitoring, garantindo que a re-projeção de ETA por
        // atraso chegue à tela mesmo sem push.
        refetchInterval: options?.refetchIntervalMs ?? false,
    })

    const services = data?.result ?? []

    // Limpa drafts cujo serviceId não pertence a esta rota. ParadaContext já cuida do
    // caso "serviço em status terminal" ao montar; este aqui pega o lixo deixado por
    // rotas antigas (motorista trocou de rota, app foi reinstalado, etc.).
    useEffect(() => {
        if (!routingId || services.length === 0) return
        const activeIds = services
            .map(s => s.id)
            .filter((id): id is string => !!id)
        if (activeIds.length === 0) return
        void clearStaleParadaDrafts(activeIds)

        // Warm do catálogo de motivos (espelho local) ao abrir a rota, para o insucesso offline: LAST_MILE na entrega,
        // TRANSFER na conferência do CD na malha (não dá para saber barato se a rota tem trecho de transferência).
        // Pela chave da query e com validade: este hook está montado em várias telas ao mesmo tempo e o efeito roda a
        // cada mudança na lista de paradas, e direto na API isso virava 12 a 14 buscas por mudança. Sem rede não tenta:
        // o insucesso usa o espelho já guardado.
        if (!onlineManager.isOnline()) return
        for (const context of ['LAST_MILE', 'TRANSFER'] as const) {
            void queryClient.prefetchQuery({
                queryKey: [KEY_OCCURRENCE_REASONS, context],
                queryFn: async () => {
                    const list = (await orderOccurrenceReasonService.findAllActive(context)).result ?? []
                    if (list.length) void saveOccurrenceReasonsMirror(list, context)
                    return list
                },
                staleTime: REASONS_WARM_FRESH_MS,
            })
        }
    }, [routingId, services, queryClient])

    return {
        services,
        isLoading,
        isError,
        refetch,
        isRefetching,
        response: data,
    }
}