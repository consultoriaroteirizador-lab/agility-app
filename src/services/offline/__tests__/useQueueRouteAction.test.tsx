import React from 'react'

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import TestRenderer, { act } from 'react-test-renderer'

import { SEM_SESSAO_PARA_FILA, updatedAtVisto, useQueueRouteAction } from '../useQueueRouteAction'

const mockEnqueue = jest.fn()
jest.mock('../routeActions', () => ({ enqueueRouteAction: (...a: unknown[]) => mockEnqueue(...a) }))
let mockOwner: string | null = 't1:d1'
jest.mock('@/services/outbox/useOutboxSync', () => ({ useOutboxOwner: () => mockOwner }))

function montar(client: QueryClient) {
  let queue!: ReturnType<typeof useQueueRouteAction>
  function Probe() {
    queue = useQueueRouteAction()
    return null
  }
  let tree!: TestRenderer.ReactTestRenderer
  act(() => {
    tree = TestRenderer.create(
      <QueryClientProvider client={client}>
        <Probe />
      </QueryClientProvider>,
    )
  })
  return { queue: () => queue, tree }
}

describe('useQueueRouteAction', () => {
  let client: QueryClient
  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
    mockEnqueue.mockResolvedValue(undefined)
    mockOwner = 't1:d1'
  })
  afterEach(() => {
    client.clear()
    jest.clearAllMocks()
  })

  it('ação de parada: baseUpdatedAt = o updatedAt da parada em cache; dono da sessão', async () => {
    client.setQueryData(['services', 's1'], { result: { id: 's1', updatedAt: '2026-12-16T10:00:00.000Z' } })
    const { queue, tree } = montar(client)

    await act(async () => {
      await queue()({ kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1', payload: {} })
    })

    expect(mockEnqueue).toHaveBeenCalledWith(
      client,
      { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1', baseUpdatedAt: '2026-12-16T10:00:00.000Z', payload: {} },
      't1:d1',
    )
    act(() => tree.unmount())
  })

  it('ação da rota: sem baseUpdatedAt', async () => {
    const { queue, tree } = montar(client)
    await act(async () => {
      await queue()({ kind: 'ROUTING_START', routingId: 'r1', payload: {} })
    })
    expect(mockEnqueue).toHaveBeenCalledWith(client, { kind: 'ROUTING_START', routingId: 'r1', payload: {} }, 't1:d1')
    act(() => tree.unmount())
  })

  it('sem sessão: rejeita e não enfileira', async () => {
    mockOwner = null
    const { queue, tree } = montar(client)
    await expect(queue()({ kind: 'ROUTING_START', routingId: 'r1', payload: {} })).rejects.toThrow(SEM_SESSAO_PARA_FILA)
    expect(mockEnqueue).not.toHaveBeenCalled()
    act(() => tree.unmount())
  })
})

describe('updatedAtVisto', () => {
  it('sem a parada em cache, usa a lista da rota; Date vira ISO', () => {
    const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
    client.setQueryData(['services', 'routing', 'r1'], { result: [{ id: 's2', updatedAt: new Date('2026-12-16T09:00:00.000Z') }] })
    expect(updatedAtVisto(client, 's2', 'r1')).toBe('2026-12-16T09:00:00.000Z')
    expect(updatedAtVisto(client, 's3', 'r1')).toBeUndefined()
    client.clear()
  })
})
