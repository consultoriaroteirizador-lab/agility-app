import { drainOutbox, onDrainSettled, OutboxRefusal, registerOutboxHandler } from '../drainOutbox'
import { createMemoryOutboxStore } from '../memoryOutboxStore'
import { deleteOutboxFiles } from '../outboxFiles'
import type { OutboxItem, OutboxStore } from '../outboxTypes'

jest.mock('../outboxFiles', () => ({
  deleteOutboxFiles: jest.fn().mockResolvedValue(undefined),
  persistOutboxFiles: jest.fn(),
}))

const base = { kind: 'FUEL_ENTRY' as const, payload: {}, files: [] as string[] }
const handler = jest.fn<Promise<void>, [OutboxItem]>()

async function seed(store: OutboxStore, ids: string[], owner = 't:a') {
  for (const id of ids) await store.enqueue({ ...base, id, owner })
}

describe('drainOutbox', () => {
  beforeEach(() => {
    handler.mockReset().mockResolvedValue(undefined)
    ;(deleteOutboxFiles as jest.Mock).mockClear()
    registerOutboxHandler('FUEL_ENTRY', handler)
  })

  it('drena em ordem e apaga o enviado', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1', '2'])
    const r = await drainOutbox('t:a', store)
    expect(handler.mock.calls.map(c => c[0].id)).toEqual(['1', '2'])
    expect(await store.list('t:a')).toEqual([])
    expect((deleteOutboxFiles as jest.Mock).mock.calls.map(c => c[0])).toEqual(['1', '2'])
    expect(r).toEqual({ sent: 2, failed: 0, stoppedOnNetwork: false, heldByServer: false })
  })

  it('erro de rede para a drenagem', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1', '2'])
    handler.mockRejectedValueOnce({ error: { code: 'AU-000' } })
    const r = await drainOutbox('t:a', store)
    expect(handler).toHaveBeenCalledTimes(1)
    const [first] = await store.list('t:a')
    expect(first).toMatchObject({ id: '1', status: 'PENDING', attempts: 1 })
    expect(r.stoppedOnNetwork).toBe(true)
  })

  it('avisa o fim da drenagem uma vez, antes de ela resolver, também quando para por rede', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1', '2'])
    const enviadosNoAviso: number[] = []
    const stop = onDrainSettled(() => enviadosNoAviso.push(handler.mock.calls.length))
    try {
      await drainOutbox('t:a', store)
      expect(enviadosNoAviso).toEqual([2])

      await seed(store, ['3', '4'])
      handler.mockRejectedValueOnce({ error: { code: 'AU-000' } })
      const r = await drainOutbox('t:a', store)
      expect(r.stoppedOnNetwork).toBe(true)
      expect(enviadosNoAviso).toEqual([2, 3])
    } finally {
      stop()
    }
  })

  it('um ouvinte que lança não derruba a drenagem', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1'])
    const stop = onDrainSettled(() => {
      throw new Error('ouvinte com defeito')
    })
    try {
      await expect(drainOutbox('t:a', store)).resolves.toEqual({ sent: 1, failed: 0, stoppedOnNetwork: false, heldByServer: false })
    } finally {
      stop()
    }
  })

  it.each([401, 408, 429])('%i mantém o item PENDING, conta a tentativa e para a drenagem', async status => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1', '2'])
    handler.mockRejectedValueOnce({ response: { status }, error: { message: 'Unauthorized' } })
    const r = await drainOutbox('t:a', store)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(await store.list('t:a')).toEqual([
      expect.objectContaining({ id: '1', status: 'PENDING', attempts: 1 }),
      expect.objectContaining({ id: '2', status: 'PENDING', attempts: 0 }),
    ])
    expect(r).toEqual({ sent: 0, failed: 0, stoppedOnNetwork: true, heldByServer: false })
  })

  it('erro depois que o dono deixou de ser o atual não marca FAILED nem conta tentativa', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1', '2'])
    let current = true
    handler.mockImplementationOnce(async () => {
      current = false
      throw { response: { status: 400 }, error: { message: 'Token inválido.' } }
    })
    const r = await drainOutbox('t:a', store, { isCurrent: () => current })
    expect(handler).toHaveBeenCalledTimes(1)
    expect(await store.list('t:a')).toEqual([
      expect.objectContaining({ id: '1', status: 'PENDING', attempts: 0, lastError: null }),
      expect.objectContaining({ id: '2', status: 'PENDING', attempts: 0 }),
    ])
    expect(r).toEqual({ sent: 0, failed: 0, stoppedOnNetwork: false, heldByServer: false })
  })

  it('erro de rede depois que o dono deixou de ser o atual também não toca o item', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1'])
    let current = true
    handler.mockImplementationOnce(async () => {
      current = false
      throw { error: { code: 'AU-000' } }
    })
    await drainOutbox('t:a', store, { isCurrent: () => current })
    expect(await store.list('t:a')).toEqual([expect.objectContaining({ id: '1', status: 'PENDING', attempts: 0 })])
  })

  it('4xx marca FAILED e segue para o próximo', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1', '2'])
    handler.mockRejectedValueOnce({ response: { status: 400 }, error: { message: 'Litros acima da capacidade.' } })
    const r = await drainOutbox('t:a', store)
    expect(handler).toHaveBeenCalledTimes(2)
    expect(await store.list('t:a')).toEqual([
      expect.objectContaining({ id: '1', status: 'FAILED', lastError: 'Litros acima da capacidade.' }),
    ])
    expect(r).toEqual({ sent: 1, failed: 1, stoppedOnNetwork: false, heldByServer: false })
  })

  it('erro que não veio do servidor (bug ao montar o envio) vira texto para o motorista, não o técnico', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1'])
    handler.mockRejectedValueOnce(new TypeError("Cannot read properties of undefined (reading 'uri')"))
    await drainOutbox('t:a', store)
    expect(await store.list('t:a')).toEqual([
      expect.objectContaining({ id: '1', status: 'FAILED', lastError: 'Não foi possível enviar.' }),
    ])
  })

  it('recusa do servidor usa o texto do tipo quando ele registra um', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1'])
    const failureMessage = jest.fn(() => 'Litros: informe um valor maior que zero.')
    registerOutboxHandler('FUEL_ENTRY', handler, { failureMessage })
    const erro = { response: { status: 400 }, error: { message: 'Bad Request', validationErrors: [{ message: 'x' }] } }
    handler.mockRejectedValueOnce(erro)
    await drainOutbox('t:a', store)
    expect(failureMessage).toHaveBeenCalledWith(erro)
    expect(await store.list('t:a')).toEqual([
      expect.objectContaining({ id: '1', status: 'FAILED', lastError: 'Litros: informe um valor maior que zero.' }),
    ])
  })

  it('com texto do tipo registrado, erro que não veio do servidor ainda vira "Não foi possível enviar."', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1'])
    const failureMessage = jest.fn(() => 'não usar')
    registerOutboxHandler('FUEL_ENTRY', handler, { failureMessage })
    handler.mockRejectedValueOnce(new Error('ENOENT: arquivo sumiu'))
    await drainOutbox('t:a', store)
    expect(failureMessage).not.toHaveBeenCalled()
    expect(await store.list('t:a')).toEqual([expect.objectContaining({ lastError: 'Não foi possível enviar.' })])
  })

  it('registrar de novo sem texto do tipo volta à mensagem da API', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1'])
    registerOutboxHandler('FUEL_ENTRY', handler, { failureMessage: () => 'antigo' })
    registerOutboxHandler('FUEL_ENTRY', handler)
    handler.mockRejectedValueOnce({ response: { status: 409 }, error: { message: 'Já registrado.' } })
    await drainOutbox('t:a', store)
    expect(await store.list('t:a')).toEqual([expect.objectContaining({ lastError: 'Já registrado.' })])
  })

  it('drenagens simultâneas enviam cada item uma vez', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1', '2'])
    await Promise.all([drainOutbox('t:a', store), drainOutbox('t:a', store)])
    expect(handler).toHaveBeenCalledTimes(2)
  })

  it('item que entra na fila durante uma drenagem sai logo depois dela, sem esperar outro gatilho', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1'])
    let release!: () => void
    handler.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
    const first = drainOutbox('t:a', store)
    await new Promise(resolve => setImmediate(resolve))
    // A ação nova (com rede, atrás da que está saindo) pede uma drenagem enquanto a primeira está no ar.
    await seed(store, ['2'])
    const second = drainOutbox('t:a', store)
    expect(second).toBe(first)
    release()
    const r = await first
    expect(handler.mock.calls.map(c => c[0].id)).toEqual(['1', '2'])
    expect(await store.list('t:a')).toEqual([])
    expect(r).toEqual({ sent: 2, failed: 0, stoppedOnNetwork: false, heldByServer: false })
  })

  it('pedido durante uma drenagem que parou por rede: não repete na hora', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1'])
    let reject!: (e: unknown) => void
    handler.mockImplementationOnce(() => new Promise<void>((_, rej) => { reject = rej }))
    const first = drainOutbox('t:a', store)
    await new Promise(resolve => setImmediate(resolve))
    void drainOutbox('t:a', store)
    reject({ error: { code: 'AU-000' } })
    const r = await first
    expect(handler).toHaveBeenCalledTimes(1)
    expect(r.stoppedOnNetwork).toBe(true)
  })

  it('drena só os itens do dono', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['a1'], 't:a')
    await seed(store, ['b1'], 't:b')
    await drainOutbox('t:a', store)
    expect(handler.mock.calls.map(c => c[0].id)).toEqual(['a1'])
    expect((await store.list('t:b')).map(i => i.id)).toEqual(['b1'])
  })

  it('FAILED não é reenviado', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1'])
    await store.markFailed('1', 'x')
    await drainOutbox('t:a', store)
    expect(handler).not.toHaveBeenCalled()
  })

  it('sem handler para o tipo, o item fica na fila intacto', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1'])
    registerOutboxHandler('FUEL_ENTRY', undefined as never)
    const r = await drainOutbox('t:a', store)
    expect(await store.list('t:a')).toEqual([expect.objectContaining({ id: '1', status: 'PENDING', attempts: 0 })])
    expect(r.sent).toBe(0)
  })

  it('para de enviar quando o dono deixa de ser o atual', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1', '2'])
    let current = true
    handler.mockImplementationOnce(async () => {
      current = false
    })
    const r = await drainOutbox('t:a', store, { isCurrent: () => current })
    expect(handler).toHaveBeenCalledTimes(1)
    expect(await store.list('t:a')).toEqual([expect.objectContaining({ id: '2', status: 'PENDING', attempts: 0 })])
    expect(r.sent).toBe(1)
  })

  it('nova drenagem do mesmo dono depois de uma cancelada envia o resto', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1', '2'])
    let release!: () => void
    handler.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
    let cancelled = false
    const first = drainOutbox('t:a', store, { isCurrent: () => !cancelled })
    await new Promise(resolve => setImmediate(resolve))
    cancelled = true
    const second = drainOutbox('t:a', store, { isCurrent: () => true })
    expect(second).not.toBe(first)
    release()
    await Promise.all([first, second])
    expect(handler.mock.calls.map(c => c[0].id)).toEqual(['1', '2'])
    expect(await store.list('t:a')).toEqual([])
  })

  it('OutboxRefusal: FAILED com a frase pronta (mesmo sendo erro de fora da API) e a fila segue', async () => {
    const store = createMemoryOutboxStore()
    await seed(store, ['1', '2'])
    registerOutboxHandler('FUEL_ENTRY', handler, { failureMessage: () => 'texto do tipo' })
    handler.mockRejectedValueOnce(new OutboxRefusal('A foto não está mais no aparelho.'))
    const r = await drainOutbox('t:a', store)
    expect(r).toEqual({ sent: 1, failed: 1, stoppedOnNetwork: false, heldByServer: false })
    const [first] = await store.list('t:a')
    expect(first).toMatchObject({ id: '1', status: 'FAILED', lastError: 'A foto não está mais no aparelho.' })
  })
})

describe('drainOutbox: 5xx segura só a rota do item', () => {
  const ERRO_500 = { response: { status: 500 }, error: { message: 'Internal server error' } }
  const rota = (id: string, routingId: string) => ({ id, routingId })

  beforeEach(() => {
    handler.mockReset().mockResolvedValue(undefined)
    for (const kind of ['FUEL_ENTRY', 'SERVICE_START'] as const) registerOutboxHandler(kind, handler)
  })

  async function seedRoute(store: OutboxStore, items: { id: string; routingId?: string }[]) {
    for (const { id, routingId } of items) {
      await store.enqueue({ id, owner: 't:a', ...(routingId ? { kind: 'SERVICE_START', payload: { routingId }, files: [] } : base) })
    }
  }

  it('5xx num item da rota R: as ações seguintes de R esperam e as de outras rotas saem', async () => {
    const store = createMemoryOutboxStore()
    await seedRoute(store, [rota('r1-a', 'R1'), rota('r2-a', 'R2'), rota('r1-b', 'R1'), rota('r2-b', 'R2')])
    handler.mockImplementation(async item => {
      if (item.id === 'r1-a') throw ERRO_500
    })
    const r = await drainOutbox('t:a', store)
    expect(handler.mock.calls.map(c => c[0].id)).toEqual(['r1-a', 'r2-a', 'r2-b'])
    expect(await store.list('t:a')).toEqual([
      expect.objectContaining({ id: 'r1-a', status: 'PENDING', attempts: 1, lastError: 'Internal server error' }),
      expect.objectContaining({ id: 'r1-b', status: 'PENDING', attempts: 0 }),
    ])
    expect(r).toEqual({ sent: 2, failed: 0, stoppedOnNetwork: false, heldByServer: true })
  })

  it('item sem rota (abastecimento) com 5xx não segura o abastecimento seguinte nem as rotas', async () => {
    const store = createMemoryOutboxStore()
    await seedRoute(store, [{ id: 'f1' }, { id: 'f2' }, rota('r1-a', 'R1')])
    handler.mockImplementation(async item => {
      if (item.id === 'f1') throw { response: { status: 503 }, error: { message: 'Service unavailable' } }
    })
    const r = await drainOutbox('t:a', store)
    expect(handler.mock.calls.map(c => c[0].id)).toEqual(['f1', 'f2', 'r1-a'])
    expect((await store.list('t:a')).map(i => i.id)).toEqual(['f1'])
    expect(r).toEqual({ sent: 2, failed: 0, stoppedOnNetwork: false, heldByServer: true })
  })

  it.each([
    ['sem rede', { error: { code: 'AU-000' } }],
    ['401', { response: { status: 401 }, error: { message: 'Unauthorized' } }],
    ['408', { response: { status: 408 }, error: { message: 'Timeout' } }],
    ['429', { response: { status: 429 }, error: { message: 'Too many' } }],
  ])('%s continua parando tudo, inclusive as outras rotas', async (_label, erro) => {
    const store = createMemoryOutboxStore()
    await seedRoute(store, [rota('r1-a', 'R1'), rota('r2-a', 'R2')])
    handler.mockRejectedValueOnce(erro)
    const r = await drainOutbox('t:a', store)
    expect(handler).toHaveBeenCalledTimes(1)
    expect(r).toEqual({ sent: 0, failed: 0, stoppedOnNetwork: true, heldByServer: false })
  })

  it('grava firstFailedAt na primeira falha 5xx e mantém nas seguintes; rede e 401 não gravam', async () => {
    const store = createMemoryOutboxStore()
    await seedRoute(store, [rota('r1-a', 'R1')])
    const agora = jest.spyOn(Date, 'now')
    try {
      agora.mockReturnValue(1_000)
      handler.mockRejectedValueOnce({ error: { code: 'AU-000' } })
      await drainOutbox('t:a', store)
      handler.mockRejectedValueOnce({ response: { status: 401 }, error: { message: 'Unauthorized' } })
      await drainOutbox('t:a', store)
      expect((await store.list('t:a'))[0]).toMatchObject({ attempts: 2, firstFailedAt: null })

      agora.mockReturnValue(2_000)
      handler.mockRejectedValueOnce(ERRO_500)
      await drainOutbox('t:a', store)
      agora.mockReturnValue(3_000)
      handler.mockRejectedValueOnce(ERRO_500)
      await drainOutbox('t:a', store)
      expect((await store.list('t:a'))[0]).toMatchObject({ attempts: 4, firstFailedAt: 2_000 })
    } finally {
      agora.mockRestore()
    }
  })

  it('item novo que pede releitura durante a drenagem não faz a rota presa ser reenviada na hora', async () => {
    const store = createMemoryOutboxStore()
    await seedRoute(store, [rota('r1-a', 'R1')])
    handler.mockImplementation(async item => {
      if (item.id === 'r1-a') {
        // A ação nova chega enquanto a primeira está no ar e pede outra drenagem.
        await seedRoute(store, [rota('r2-a', 'R2')])
        void drainOutbox('t:a', store)
        throw ERRO_500
      }
    })
    const r = await drainOutbox('t:a', store)
    expect(handler.mock.calls.map(c => c[0].id)).toEqual(['r1-a', 'r2-a'])
    expect(r).toEqual({ sent: 1, failed: 0, stoppedOnNetwork: false, heldByServer: true })
  })
})
