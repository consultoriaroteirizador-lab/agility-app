import { QueryClient } from '@tanstack/react-query'

import { PERSIST_MAX_AGE_MS, ROUTE_OFFLINE_KEY_PREFIXES, createRoutePersister, persistBuster, shouldPersistQuery } from '../queryPersister'

jest.mock('expo-sqlite/kv-store', () => {
  const mem = new Map<string, string>()
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (k: string) => mem.get(k) ?? null),
      setItem: jest.fn(async (k: string, v: string) => { mem.set(k, v) }),
      removeItem: jest.fn(async (k: string) => { mem.delete(k) }),
    },
  }
})

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '9.9.9' } } }))

function build(key: unknown[], opts: { error?: boolean } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  if (opts.error) {
    void qc.fetchQuery({ queryKey: key, queryFn: () => Promise.reject(new Error('x')) }).catch(() => undefined)
    return { qc, ready: new Promise(r => setTimeout(r, 0)).then(() => qc.getQueryCache().find({ queryKey: key })!) }
  }
  qc.setQueryData(key, { ok: true })
  return { qc, ready: Promise.resolve(qc.getQueryCache().find({ queryKey: key })!) }
}

describe('shouldPersistQuery', () => {
  it.each([
    [['services', 'routing', 'r1']],
    [['services', 's1']],
    [['routings', 'my-routings', 'ACTIVE']],
    [['routings', 'r1']],
    [['routings', 'map-data', 'r1']],
    [['routings', 'pending-returns', 'r1']],
    [['routings', 'non-delivered', 'r1']],
    [['serviceLines', 's1', 'items']],
    [['form-groups', 'f1']],
    [['order-occurrence-reasons', 'LAST_MILE']],
    [['driver', 'me']],
  ])('persiste %j com sucesso', async (key) => {
    const { qc, ready } = build(key as unknown[])
    expect(shouldPersistQuery(await ready)).toBe(true)
    qc.clear()
  })

  it('não persiste chave fora da lista', async () => {
    const { qc, ready } = build(['wallet', 'summary'])
    expect(shouldPersistQuery(await ready)).toBe(false)
    qc.clear()
  })

  it.each([
    [['services', 's1', 'service-draft']],
    [['services', 's1', 'attempts']],
    [['routings', 'broadcasting']],
    [['routings', 'count', 'ASSIGNED']],
    [['routings', 'summary', 'r1']],
    [['routings', 'return-manifest', 'r1']],
    [['routings', 'in-progress']],
    [['services', 'pending']],
    // O histórico inteiro do motorista (centenas de rotas) e o filtro da tela de equipe não servem offline.
    [['routings', 'my-routings', undefined]],
    [['routings', 'my-routings', 'IN_PROGRESS']],
  ])('não persiste %j (fora da lista da rota)', async (key) => {
    const { qc, ready } = build(key as unknown[])
    expect(shouldPersistQuery(await ready)).toBe(false)
    qc.clear()
  })

  it('não persiste query com erro', async () => {
    const { qc, ready } = build(['services', 'routing', 'r1'], { error: true })
    expect(shouldPersistQuery(await ready)).toBe(false)
    qc.clear()
  })

  it('lista os prefixos combinados', () => {
    expect(ROUTE_OFFLINE_KEY_PREFIXES).toContainEqual(['serviceLines'])
  })
})

describe('persistBuster / maxAge / persister', () => {
  it('muda quando o dono muda e traz a versão', () => {
    expect(persistBuster('t:u1')).toBe('9.9.9:t:u1')
    expect(persistBuster('t:u1')).not.toBe(persistBuster('t:u2'))
    expect(persistBuster(null)).toBe('9.9.9:anon')
  })

  it('guarda por 48 h', () => {
    expect(PERSIST_MAX_AGE_MS).toBe(48 * 60 * 60_000)
  })

  it('o persister grava e lê pelo kv-store na chave combinada', async () => {
    const persister = createRoutePersister()!
    const state = { buster: 'b', timestamp: 1, clientState: { mutations: [], queries: [] } }
    await persister.persistClient(state)
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const kv = require('expo-sqlite/kv-store').default
    expect(kv.setItem).toHaveBeenCalledWith('agility-query-cache', expect.any(String))
    expect(await persister.restoreClient()).toEqual(state)
    await persister.removeClient()
    expect(await persister.restoreClient()).toBeUndefined()
  })
})
