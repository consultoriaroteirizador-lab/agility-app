import { createMemoryOutboxStore } from '../memoryOutboxStore'
import { subscribeOutbox } from '../outboxEvents'

const base = { kind: 'FUEL_ENTRY' as const, owner: 'u1', payload: { a: 1 }, files: ['f.jpg'] }

describe('memoryOutboxStore', () => {
  it('lista por dono na ordem de criação', async () => {
    const s = createMemoryOutboxStore()
    await s.enqueue({ ...base, id: 'a' })
    await s.enqueue({ ...base, id: 'b' })
    await s.enqueue({ ...base, id: 'c', owner: 'u2' })
    expect((await s.list('u1')).map(i => i.id)).toEqual(['a', 'b'])
    expect(await s.list('outro')).toEqual([])
    const [first] = await s.list('u1')
    expect(first).toMatchObject({ status: 'PENDING', attempts: 0, lastError: null, payload: { a: 1 } })
  })

  it('id repetido não duplica', async () => {
    const s = createMemoryOutboxStore()
    await s.enqueue({ ...base, id: 'a' })
    await s.enqueue({ ...base, id: 'a' })
    expect(await s.list('u1')).toHaveLength(1)
  })

  it('markFailed deixa FAILED com a mensagem', async () => {
    const s = createMemoryOutboxStore()
    await s.enqueue({ ...base, id: 'a' })
    await s.markFailed('a', 'recusado')
    expect((await s.list('u1'))[0]).toMatchObject({ status: 'FAILED', lastError: 'recusado' })
  })

  it('bumpAttempt soma 1 e mantém PENDING', async () => {
    const s = createMemoryOutboxStore()
    await s.enqueue({ ...base, id: 'a' })
    await s.bumpAttempt('a', 'sem rede')
    expect((await s.list('u1'))[0]).toMatchObject({ status: 'PENDING', attempts: 1, lastError: 'sem rede' })
  })

  it('markSent e discard removem', async () => {
    const s = createMemoryOutboxStore()
    await s.enqueue({ ...base, id: 'a' })
    await s.enqueue({ ...base, id: 'b' })
    await s.markSent('a')
    await s.discard('b')
    expect(await s.list('u1')).toEqual([])
  })

  it('subscribeOutbox é chamado a cada mudança e para após cancelar', async () => {
    const s = createMemoryOutboxStore()
    const fn = jest.fn()
    const off = subscribeOutbox(fn)
    await s.enqueue({ ...base, id: 'a' })
    await s.bumpAttempt('a', 'x')
    await s.markFailed('a', 'x')
    await s.markSent('a')
    expect(fn).toHaveBeenCalledTimes(4)
    off()
    await s.enqueue({ ...base, id: 'b' })
    expect(fn).toHaveBeenCalledTimes(4)
  })
})
