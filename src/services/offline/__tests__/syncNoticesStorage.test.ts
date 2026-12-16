import { storage } from '@/services/storage/storage'

import { addSyncNotice, dismissSyncNotice, listSyncNotices, subscribeSyncNotices, type SyncNotice } from '../syncNoticesStorage'

jest.mock('@/services/storage/storage', () => {
  const mem = new Map<string, unknown>()
  return {
    storage: {
      getItem: jest.fn(async (k: string) => (mem.has(k) ? mem.get(k) : null)),
      setItem: jest.fn(async (k: string, v: unknown) => {
        mem.set(k, v)
      }),
      removeItem: jest.fn(async (k: string) => {
        mem.delete(k)
      }),
      __mem: mem,
    },
  }
})
const mocked = storage as jest.Mocked<typeof storage> & { __mem: Map<string, unknown> }

const notice = (id: string, extra: Partial<SyncNotice> = {}): SyncNotice => ({
  id,
  kind: 'CONFLICT',
  serviceId: 's1',
  routingId: 'r1',
  stopCode: 'P-1',
  createdAt: 1,
  ...extra,
})

describe('syncNoticesStorage', () => {
  beforeEach(() => {
    mocked.__mem.clear()
    jest.clearAllMocks()
  })

  it('grava por dono, lista na ordem, e outro dono não vê', async () => {
    await addSyncNotice('t:u', notice('n1'))
    await addSyncNotice('t:u', notice('n2', { kind: 'CODE_MISMATCH' }))
    expect((await listSyncNotices('t:u')).map(n => n.id)).toEqual(['n1', 'n2'])
    expect(await listSyncNotices('t:outro')).toEqual([])
    expect(mocked.setItem).toHaveBeenCalledWith('sync-notices:t:u', expect.any(Array))
  })

  it('o mesmo id não duplica (reenvio do mesmo item)', async () => {
    await addSyncNotice('t:u', notice('n1'))
    await addSyncNotice('t:u', notice('n1'))
    expect(await listSyncNotices('t:u')).toHaveLength(1)
  })

  it('dispensa pelo id', async () => {
    await addSyncNotice('t:u', notice('n1'))
    await addSyncNotice('t:u', notice('n2'))
    await dismissSyncNotice('t:u', 'n1')
    expect((await listSyncNotices('t:u')).map(n => n.id)).toEqual(['n2'])
  })

  it('avisa quem escuta a cada mudança', async () => {
    const listener = jest.fn()
    const unsubscribe = subscribeSyncNotices(listener)
    await addSyncNotice('t:u', notice('n1'))
    await dismissSyncNotice('t:u', 'n1')
    unsubscribe()
    await addSyncNotice('t:u', notice('n2'))
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('falha do storage nunca lança: grava em silêncio, lê vazio', async () => {
    mocked.getItem.mockRejectedValueOnce(new Error('x'))
    await expect(addSyncNotice('t:u', notice('n1'))).resolves.toBeUndefined()
    mocked.getItem.mockRejectedValueOnce(new Error('x'))
    await expect(listSyncNotices('t:u')).resolves.toEqual([])
  })
})
