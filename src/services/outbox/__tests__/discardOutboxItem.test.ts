import { discardOutboxItem } from '../discardOutboxItem'
import { createMemoryOutboxStore } from '../memoryOutboxStore'
import { deleteOutboxFiles } from '../outboxFiles'

jest.mock('../outboxFiles', () => ({ deleteOutboxFiles: jest.fn().mockResolvedValue(undefined), persistOutboxFiles: jest.fn() }))

const mockDeleteFiles = deleteOutboxFiles as jest.Mock

beforeEach(() => mockDeleteFiles.mockReset().mockResolvedValue(undefined))

describe('discardOutboxItem (qualquer tipo: abastecimento ou ação da rota)', () => {
  it('apaga a linha da fila e as cópias das fotos', async () => {
    const store = createMemoryOutboxStore()
    await store.enqueue({ id: 'a1', kind: 'SERVICE_COMPLETION', owner: 't:u', payload: { routingId: 'r1' }, files: ['file://x/0.jpg'] })
    await store.markFailed('a1', 'Parada não pertence à sua rota.')

    await discardOutboxItem('a1', store)

    expect(await store.list('t:u')).toEqual([])
    expect(mockDeleteFiles).toHaveBeenCalledWith('a1')
  })

  it('falha ao apagar as fotos depois de a linha sair: engole (a linha já saiu)', async () => {
    const store = createMemoryOutboxStore()
    await store.enqueue({ id: 'a1', kind: 'FUEL_ENTRY', owner: 't:u', payload: {}, files: [] })
    mockDeleteFiles.mockRejectedValue(new Error('io'))
    await expect(discardOutboxItem('a1', store)).resolves.toBeUndefined()
    expect(await store.list('t:u')).toEqual([])
  })

  it('falha ao apagar a linha: sobe, e as fotos ficam', async () => {
    const store = createMemoryOutboxStore()
    store.discard = jest.fn().mockRejectedValue(new Error('sqlite'))
    await expect(discardOutboxItem('a1', store)).rejects.toThrow('sqlite')
    expect(mockDeleteFiles).not.toHaveBeenCalled()
  })
})
