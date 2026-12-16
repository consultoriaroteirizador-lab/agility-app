import React from 'react'

import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import type { PersistedClient, Persister } from '@tanstack/react-query-persist-client'
import TestRenderer, { act } from 'react-test-renderer'

import { PersistedQueryGate } from '../PersistedQueryGate'
import { PERSIST_MAX_AGE_MS, persistBuster } from '../routePersistPolicy'

let mockOwner: string | null = null
jest.mock('@/services/outbox', () => ({ useOutboxOwner: () => mockOwner }))

let mockStored: PersistedClient | undefined
const mockPersister: Persister = {
  persistClient: jest.fn(async (c: PersistedClient) => { mockStored = c }),
  restoreClient: jest.fn(async () => mockStored),
  removeClient: jest.fn(async () => { mockStored = undefined }),
}
jest.mock('../queryPersister', () => ({
  ...jest.requireActual('../routePersistPolicy'),
  createRoutePersister: () => mockPersister,
}))

const blob = (owner: string, key: unknown[], data: unknown): PersistedClient => ({
  buster: persistBuster(owner),
  timestamp: Date.now(),
  clientState: {
    mutations: [],
    queries: [{ dehydratedAt: Date.now(), queryKey: key, queryHash: JSON.stringify(key), state: { data, dataUpdateCount: 1, dataUpdatedAt: Date.now(), error: null, errorUpdateCount: 0, errorUpdatedAt: 0, fetchFailureCount: 0, fetchFailureReason: null, fetchMeta: null, isInvalidated: false, status: 'success', fetchStatus: 'idle' } }],
  },
})

let seen: unknown
function Child() {
  const q = useQuery({ queryKey: ['services', 's1'], queryFn: () => new Promise(() => undefined), enabled: true, staleTime: Infinity })
  seen = q.data
  return null
}

function mount(client: QueryClient) {
  let tree!: TestRenderer.ReactTestRenderer
  act(() => {
    tree = TestRenderer.create(
      <QueryClientProvider client={client}>
        <PersistedQueryGate><Child /></PersistedQueryGate>
      </QueryClientProvider>,
    )
  })
  return tree
}
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

describe('PersistedQueryGate', () => {
  let client: QueryClient
  beforeEach(() => {
    jest.clearAllMocks()
    seen = undefined
    mockStored = undefined
    client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  })
  afterEach(() => client.clear())

  it('sem dono não restaura nada', async () => {
    mockOwner = null
    mockStored = blob('t:u', ['services', 's1'], { ok: 1 })
    const tree = mount(client)
    await flush()
    expect(mockPersister.restoreClient).not.toHaveBeenCalled()
    expect(seen).toBeUndefined()
    act(() => tree.unmount())
  })

  it('com dono o dado restaurado chega ao useQuery do filho', async () => {
    mockOwner = 't:u'
    mockStored = blob('t:u', ['services', 's1'], { ok: 1 })
    const tree = mount(client)
    await flush()
    expect(seen).toEqual({ ok: 1 })
    act(() => tree.unmount())
  })

  it('o dado restaurado sobrevive a mais de 5 min sem observador', async () => {
    jest.useFakeTimers()
    try {
      mockOwner = 't:u'
      mockStored = blob('t:u', ['serviceLines', 's9', 'items'], { linhas: 1 })
      const client2 = new QueryClient() // gcTime padrão: só o hydrateOptions do gate o protege
      const tree = mount(client2)
      await flush()
      await act(async () => { await jest.advanceTimersByTimeAsync(PERSIST_MAX_AGE_MS / 100) })
      expect(client2.getQueryData(['serviceLines', 's9', 'items'])).toEqual({ linhas: 1 })
      act(() => tree.unmount())
      client2.clear()
    } finally {
      jest.useRealTimers()
    }
  })

  it('troca de dono: o blob do dono anterior é descartado e nunca hidratado', async () => {
    mockOwner = 't:A'
    const treeA = mount(client)
    await flush()
    act(() => treeA.unmount())
    mockStored = blob('t:A', ['services', 's1'], { doA: true })

    mockOwner = null
    const treeNull = mount(client)
    await flush()
    expect(seen).toBeUndefined()
    act(() => treeNull.unmount())

    mockOwner = 't:B'
    const treeB = mount(client)
    await flush()
    expect(seen).toBeUndefined()
    expect(mockPersister.removeClient).toHaveBeenCalled()
    act(() => treeB.unmount())
  })
})
