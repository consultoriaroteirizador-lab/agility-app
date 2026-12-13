import { BaseResponse } from '@/api'
import { apiAgility } from '@/api/apiConfig'
import type { Id } from '@/types/base'

import type {
    CreateRoutingRequest,
    UpdateRoutingRequest,
    ListRoutingsRequest,
    RoutingResponse,
    RoutingCountResponse,
    RoutingSummaryResponse,
    RoutingMapDataResponse,
    BroadcastingQueryRequest,
    AcceptRoutingRequest,
    RoutingsAggregatedSummaryResponse,
    RoutingHandoffRequest,
    RoutingHandoffResult,
    RouteNonDeliveredItemResponse,
} from './dto'


async function create(payload: CreateRoutingRequest): Promise<BaseResponse<RoutingResponse>> {
    const { data } = await apiAgility.post<BaseResponse<RoutingResponse>>('/routings', payload)
    return data
}

async function findAll(params: ListRoutingsRequest = {}): Promise<BaseResponse<RoutingResponse[]>> {
    const { data } = await apiAgility.get<BaseResponse<RoutingResponse[]>>('/routings', {
        params: {
            ...(params.status && { status: params.status }),
            ...(params.driverId && { driverId: params.driverId }),
            ...(params.date && { date: params.date }),
        },
    })
    return data
}

async function getAggregatedSummary(status?: string): Promise<BaseResponse<RoutingsAggregatedSummaryResponse>> {
    const { data } = await apiAgility.get<BaseResponse<RoutingsAggregatedSummaryResponse>>('/routings/summary', {
        params: status ? { status } : {},
    })
    return data
}

async function findPending(): Promise<BaseResponse<RoutingResponse[]>> {
    const { data } = await apiAgility.get<BaseResponse<RoutingResponse[]>>('/routings/pending')
    return data
}

async function findBroadcasting(params?: BroadcastingQueryRequest): Promise<BaseResponse<RoutingResponse[]>> {
    const { data } = await apiAgility.get<BaseResponse<RoutingResponse[]>>('/routings/broadcasting', {
        params: {
            ...(params?.driverLatitude !== undefined && { driverLatitude: params.driverLatitude }),
            ...(params?.driverLongitude !== undefined && { driverLongitude: params.driverLongitude }),
        },
    })
    return data
}

async function findInProgress(): Promise<BaseResponse<RoutingResponse[]>> {
    const { data } = await apiAgility.get<BaseResponse<RoutingResponse[]>>('/routings/in-progress')
    return data
}

async function findMyRoutings(params: ListRoutingsRequest = {}): Promise<BaseResponse<RoutingResponse[]>> {
    if (__DEV__) {
        console.log('[routingAPI.findMyRoutings] Chamando API com params:', params);
    }
    const { data } = await apiAgility.get<BaseResponse<RoutingResponse[]>>('/routings/my-routings', {
        params: {
            ...(params.status && { status: params.status }),
        },
    });
    if (__DEV__) {
        console.log('[routingAPI.findMyRoutings] Resposta:', data?.success, 'Result é array?', Array.isArray(data?.result));
    }
    return data;
}

async function count(status?: string): Promise<BaseResponse<RoutingCountResponse>> {
    const { data } = await apiAgility.get<BaseResponse<RoutingCountResponse>>('/routings/count', {
        params: status ? { status } : {},
    })
    return data
}

async function findById(id: Id): Promise<BaseResponse<RoutingResponse>> {
    const { data } = await apiAgility.get<BaseResponse<RoutingResponse>>(`/routings/${id}`)
    return data
}

async function update(
    id: Id,
    payload: UpdateRoutingRequest,
): Promise<BaseResponse<RoutingResponse>> {
    // Backend expõe @Put(':id') para atualização (não PATCH).
    const { data } = await apiAgility.put<BaseResponse<RoutingResponse>>(`/routings/${id}`, payload)
    return data
}

async function publish(id: Id): Promise<BaseResponse<RoutingResponse>> {
    const { data } = await apiAgility.patch<BaseResponse<RoutingResponse>>(`/routings/${id}/publish`)
    return data
}

async function assignDriver(id: Id, driverId: Id): Promise<BaseResponse<RoutingResponse>> {
    const { data } = await apiAgility.patch<BaseResponse<RoutingResponse>>(`/routings/${id}/assign-driver/${driverId}`)
    return data
}

async function unassignDriver(id: Id): Promise<BaseResponse<RoutingResponse>> {
    const { data } = await apiAgility.patch<BaseResponse<RoutingResponse>>(`/routings/${id}/unassign-driver`)
    return data
}

async function assignVehicle(id: Id, vehicleId: Id): Promise<BaseResponse<RoutingResponse>> {
    const { data } = await apiAgility.patch<BaseResponse<RoutingResponse>>(`/routings/${id}/assign-vehicle/${vehicleId}`)
    return data
}

async function start(id: Id): Promise<BaseResponse<RoutingResponse>> {
    const { data } = await apiAgility.patch<BaseResponse<RoutingResponse>>(`/routings/${id}/start`)
    return data
}

/** Reabre a parada com insucesso no fim da rota em andamento (F6, item 22). */
async function reopenStop(routingId: Id, serviceId: Id): Promise<BaseResponse<{ routingId: string; serviceId: string }>> {
    const { data } = await apiAgility.post<BaseResponse<{ routingId: string; serviceId: string }>>(
        `/routings/${routingId}/services/${serviceId}/reopen`,
    )
    return data
}

async function complete(id: Id): Promise<BaseResponse<RoutingResponse>> {
    const { data } = await apiAgility.patch<BaseResponse<RoutingResponse>>(`/routings/${id}/complete`)
    return data
}

async function cancel(id: Id): Promise<BaseResponse<RoutingResponse>> {
    const { data } = await apiAgility.patch<BaseResponse<RoutingResponse>>(`/routings/${id}/cancel`)
    return data
}

async function remove(id: Id): Promise<BaseResponse<RoutingResponse>> {
    const { data } = await apiAgility.delete<BaseResponse<RoutingResponse>>(`/routings/${id}`)
    return data
}

async function getSummary(id: Id): Promise<BaseResponse<RoutingSummaryResponse>> {
    const { data } = await apiAgility.get<BaseResponse<RoutingSummaryResponse>>(`/routings/${id}/summary`)
    return data
}

async function getMapData(id: Id): Promise<BaseResponse<RoutingMapDataResponse>> {
    const { data } = await apiAgility.get<BaseResponse<RoutingMapDataResponse>>(`/routings/${id}/map-data`)
    return data
}

async function acceptRouting(id: Id, payload?: AcceptRoutingRequest): Promise<BaseResponse<RoutingResponse>> {
    const { data } = await apiAgility.post<BaseResponse<RoutingResponse>>(`/routings/${id}/accept`, payload || {})
    return data
}

export interface ReturnManifestItem {
    material: string
    sku: string | null
    unit: string | null
    quantity: number
    origin: 'PICKUP' | 'UNDELIVERED'
    /** Motivo do retorno (separado da quantidade): FAILED | PARTIAL | MISSING | DAMAGED | REFUSED. */
    reason?: string | null
    /** Quantidade efetivamente entregue (o que não volta). */
    delivered?: number | null
    serviceId: string
    serviceCode: string | null
    /** Número de série do item, quando houver. */
    serialNumber?: string | null
}

export interface ReturnManifestResponse {
    routingId: string
    items: ReturnManifestItem[]
}

async function getReturnManifest(id: Id): Promise<BaseResponse<ReturnManifestResponse>> {
    const { data } = await apiAgility.get<BaseResponse<ReturnManifestResponse>>(`/routings/${id}/return-manifest`)
    return data
}

/**
 * O que ainda falta devolver ao CD nesta rota, direto das tentativas de entrega.
 *
 * Complementa o manifesto (que é de MATERIAL) e substitui a dedução que a tela
 * fazia por status de pedido: o pedido CANCELADO devolvido sai da rota no mesmo
 * gesto do cancelamento, então nunca apareceria naquela lista.
 */
export interface PendingReturnResponse {
    serviceId: string
    serviceCode: string | null
    title: string | null
    /** Status atual do pedido: `CANCELED` é o cartão de cancelado devolvido. */
    serviceStatus: string | null
    reasonName: string | null
    sideEffect: string
    attemptNumber: number
    maxAttempts: number
}

async function findPendingReturns(id: Id): Promise<BaseResponse<PendingReturnResponse[]>> {
    const { data } = await apiAgility.get<BaseResponse<PendingReturnResponse[]>>(`/routings/${id}/pending-returns`)
    return data
}

async function handoff(id: Id, payload: RoutingHandoffRequest): Promise<BaseResponse<RoutingHandoffResult>> {
    const { data } = await apiAgility.post<BaseResponse<RoutingHandoffResult>>(`/routings/${id}/handoff`, payload)
    return data
}

/**
 * Ledger de não-entregues (cancelados / devolvidos à fila / insucesso) da rota.
 *
 * A resposta VEM ENVELOPADA em BaseResponse — o ResponseInterceptor global do
 * backend envolve tudo em `{ success, result, error }`, inclusive o array deste
 * endpoint. Ler `data` como array (como fazia antes) dava sempre `[]`, e o
 * fallback silencioso escondia o erro: a lista de "Concluídas com insucesso"
 * nascia vazia mesmo com o ledger cheio.
 */
async function findNonDelivered(id: Id): Promise<RouteNonDeliveredItemResponse[]> {
    const { data } = await apiAgility.get<BaseResponse<RouteNonDeliveredItemResponse[]>>(
        `/routings/${id}/non-delivered`,
    )
    return Array.isArray(data?.result) ? data.result : []
}

export const routingAPI = {
    create,
    findAll,
    findPending,
    findBroadcasting,
    findInProgress,
    findMyRoutings,
    count,
    findById,
    update,
    publish,
    assignDriver,
    unassignDriver,
    assignVehicle,
    start,
    reopenStop,
    complete,
    cancel,
    remove,
    getSummary,
    getMapData,
    acceptRouting,
    getAggregatedSummary,
    getReturnManifest,
    findPendingReturns,
    handoff,
    findNonDelivered,
}


