/**
 * O hook aquece os motivos de ocorrência (para o insucesso offline) quando a rota carrega. Ele está montado em
 * várias telas ao mesmo tempo (detalhe da rota, parada, mapa, contexto da parada, insucesso), e o aquecimento ia
 * direto na API: no aparelho em 18/12/2026, cada mudança na lista de paradas virava 12 a 14 buscas no mesmo segundo,
 * inclusive sem rede (220 dos ~620 GETs da sincronização da fila).
 */
import React from 'react'

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import TestRenderer, { act } from 'react-test-renderer'

import { useFindServicesByRoutingId } from '../useFindServicesByRoutingId'

const mockFindByRoutingId = jest.fn()
jest.mock('../../serviceService', () => ({
    serviceService: { findByRoutingId: (...a: unknown[]) => mockFindByRoutingId(...a) },
}))

const mockFindAllActive = jest.fn()
jest.mock('@/domain/agility/order-occurrence-reason/orderOccurrenceReasonService', () => ({
    orderOccurrenceReasonService: { findAllActive: (...a: unknown[]) => mockFindAllActive(...a) },
}))

const mockSaveMirror = jest.fn()
jest.mock('@/services/storage/occurrenceReasonsStorage', () => ({
    saveOccurrenceReasonsMirror: (...a: unknown[]) => mockSaveMirror(...a),
}))

jest.mock('@/services/storage/paradaDraftStorage', () => ({ clearStaleParadaDrafts: jest.fn() }))

let queryClient: QueryClient
let tree: TestRenderer.ReactTestRenderer | undefined

function Probe() {
    useFindServicesByRoutingId('r1')
    return null
}

async function montarVarios(n: number) {
    await act(async () => {
        tree = TestRenderer.create(
            <QueryClientProvider client={queryClient}>
                {Array.from({ length: n }, (_, i) => <Probe key={i} />)}
            </QueryClientProvider>,
        )
    })
    // a lista de paradas chega e o efeito roda em cada instância
    await act(async () => {
        await new Promise(r => setTimeout(r, 0))
    })
}

beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
    mockFindByRoutingId.mockReset().mockResolvedValue({ result: [{ id: 's1' }, { id: 's2' }] })
    mockFindAllActive.mockReset().mockResolvedValue({ result: [{ id: 'm1' }] })
    mockSaveMirror.mockReset()
    onlineManager.setOnline(true)
})

afterEach(() => {
    act(() => tree?.unmount())
    tree = undefined
    queryClient.clear()
    onlineManager.setOnline(true)
})

describe('useFindServicesByRoutingId: aquecimento dos motivos de ocorrência', () => {
    it('com o hook montado em várias telas, busca cada contexto uma vez só e guarda o espelho', async () => {
        await montarVarios(5)

        expect(mockFindAllActive.mock.calls.map(c => c[0]).sort()).toEqual(['LAST_MILE', 'TRANSFER'])
        expect(mockSaveMirror).toHaveBeenCalledWith([{ id: 'm1' }], 'LAST_MILE')
        expect(mockSaveMirror).toHaveBeenCalledWith([{ id: 'm1' }], 'TRANSFER')
    })

    it('sem rede não tenta buscar (o insucesso usa o espelho já guardado)', async () => {
        queryClient.setQueryData(['services', 'routing', 'r1'], { result: [{ id: 's1' }] })
        onlineManager.setOnline(false)

        await montarVarios(3)

        expect(mockFindAllActive).not.toHaveBeenCalled()
    })
})
