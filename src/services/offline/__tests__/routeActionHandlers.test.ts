import { QueryClient } from '@tanstack/react-query'

import { drainOutbox } from '@/services/outbox/drainOutbox'
import { createMemoryOutboxStore } from '@/services/outbox/memoryOutboxStore'
import { requestOutboxDrain } from '@/services/outbox/outboxEvents'
import type { OutboxStore } from '@/services/outbox/outboxTypes'

import { registerRouteActionHandlers } from '../routeActionHandlers'
import { enqueueRouteAction, type RouteActionInput } from '../routeActions'
import { listSyncNotices } from '../syncNoticesStorage'

const mockPost = jest.fn()
jest.mock('@/api/apiConfig', () => ({ apiAgility: { post: (...a: unknown[]) => mockPost(...a) } }))

const mockUploadPhotos = jest.fn()
const mockUploadSignature = jest.fn()
jest.mock('@/domain/agility/service/serviceUploadUtils', () => ({
  uploadServicePhotoUris: (...a: unknown[]) => mockUploadPhotos(...a),
  uploadSignature: (...a: unknown[]) => mockUploadSignature(...a),
}))

const mockPersist = jest.fn()
const mockDeleteFiles = jest.fn()
jest.mock('@/services/outbox/outboxFiles', () => ({
  persistOutboxFiles: (...a: unknown[]) => mockPersist(...a),
  deleteOutboxFiles: (...a: unknown[]) => mockDeleteFiles(...a),
}))

let mockStore: OutboxStore
jest.mock('@/services/outbox/getOutboxStore', () => ({ getOutboxStore: () => mockStore }))

jest.mock('@/services/outbox/outboxEvents', () => {
  const actual = jest.requireActual('@/services/outbox/outboxEvents')
  return { ...actual, requestOutboxDrain: jest.fn() }
})

const mockFileInfo = jest.fn()
jest.mock('expo-file-system/legacy', () => ({ getInfoAsync: (...a: unknown[]) => mockFileInfo(...a) }))

let mockUuidSeq = 0
jest.mock('expo-crypto', () => ({ randomUUID: () => `uuid-${++mockUuidSeq}` }))

jest.mock('@/services/storage/storage', () => {
  const mem = new Map<string, unknown>()
  return {
    storage: {
      getItem: async (k: string) => (mem.has(k) ? mem.get(k) : null),
      setItem: async (k: string, v: unknown) => {
        mem.set(k, v)
      },
      removeItem: async (k: string) => {
        mem.delete(k)
      },
      __mem: mem,
    },
  }
})

const OWNER = 't:u'
const NOW = '2026-12-16T12:00:00.000Z'
const synced = (outcome: string, extra: Record<string, unknown> = {}) => ({
  data: { success: true, result: { actionId: 'x', outcome, ...extra } },
})

let qc: QueryClient
beforeEach(() => {
  jest.clearAllMocks()
  jest.useFakeTimers({ now: new Date(NOW), doNotFake: ['setTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] })
  mockUuidSeq = 0
  ;(jest.requireMock('@/services/storage/storage') as { storage: { __mem: Map<string, unknown> } }).storage.__mem.clear()
  mockStore = createMemoryOutboxStore()
  qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'IN_ATTENDANCE', identificationCode: 'P-7', updatedAt: '2026-12-16T11:00:00.000Z' } })
  mockPersist.mockImplementation(async (id: string, uris: string[]) => uris.map((_, i) => `file://doc/outbox/${id}/${i}.jpg`))
  mockDeleteFiles.mockResolvedValue(undefined)
  mockFileInfo.mockResolvedValue({ exists: true })
  mockPost.mockResolvedValue(synced('APPLIED'))
  registerRouteActionHandlers(qc)
})
afterEach(() => {
  jest.useRealTimers()
  qc.clear()
})

const COMPLETION: RouteActionInput = {
  kind: 'SERVICE_COMPLETION',
  routingId: 'r1',
  serviceId: 's1',
  baseUpdatedAt: '2026-12-16T11:00:00.000Z',
  payload: { notes: 'ok', receivedBy: 'Ana', photoProof: 'ja-subida', pickupCompletion: { receivedBy: 'Beto' } },
  localFiles: [
    { field: 'photoProof', uris: ['file://cache/a.jpg', 'file://cache/b.jpg'] },
    { field: 'customerSignature', uris: ['file://cache/sig.png'] },
    { field: 'pickupCompletion.photoProof', uris: ['file://cache/c.jpg'] },
    { field: 'pickupCompletion.customerSignature', uris: ['file://cache/sig2.png'] },
  ],
}

describe('enqueueRouteAction', () => {
  it('guarda com id novo, hora de agora e o updatedAt visto; persiste os arquivos; projeta; pede a drenagem', async () => {
    await enqueueRouteAction(qc, COMPLETION, OWNER)

    expect(mockPersist).toHaveBeenCalledWith('uuid-1', [
      'file://cache/a.jpg',
      'file://cache/b.jpg',
      'file://cache/sig.png',
      'file://cache/c.jpg',
      'file://cache/sig2.png',
    ])
    const [item] = await mockStore.list(OWNER)
    expect(item).toMatchObject({
      id: 'uuid-1',
      kind: 'SERVICE_COMPLETION',
      owner: OWNER,
      status: 'PENDING',
      files: [0, 1, 2, 3, 4].map(i => `file://doc/outbox/uuid-1/${i}.jpg`),
      payload: {
        occurredAt: NOW,
        routingId: 'r1',
        serviceId: 's1',
        baseUpdatedAt: '2026-12-16T11:00:00.000Z',
        payload: COMPLETION.payload,
        localFiles: [
          { field: 'photoProof', uris: ['file://doc/outbox/uuid-1/0.jpg', 'file://doc/outbox/uuid-1/1.jpg'] },
          { field: 'customerSignature', uris: ['file://doc/outbox/uuid-1/2.jpg'] },
          { field: 'pickupCompletion.photoProof', uris: ['file://doc/outbox/uuid-1/3.jpg'] },
          { field: 'pickupCompletion.customerSignature', uris: ['file://doc/outbox/uuid-1/4.jpg'] },
        ],
      },
    })
    expect(qc.getQueryData(['services', 's1'])).toMatchObject({ result: { status: 'COMPLETED', __pendingSync: true } })
    expect(requestOutboxDrain).toHaveBeenCalledTimes(1)
  })

  it('hora do toque: o occurredAt de quem chama vale (a chamada online pode ter caído depois de 60 s)', async () => {
    await enqueueRouteAction(qc, { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1', payload: {}, occurredAt: '2026-12-16T11:59:00.000Z' }, OWNER)
    const [item] = await mockStore.list(OWNER)
    expect(item.payload).toMatchObject({ occurredAt: '2026-12-16T11:59:00.000Z' })
  })

  it('id de quem chama: o mesmo do envio online (clientActionId) vira o id do item e vai ao driver-sync', async () => {
    const answer = { formGroupId: 'fg1', respondedAt: NOW, entityType: 'SERVICE', entityId: 's1', formAnswers: [] }
    await enqueueRouteAction(qc, { id: 'acao-123', kind: 'FORM_ANSWER', routingId: 'r1', serviceId: 's1', payload: answer }, OWNER)
    const [item] = await mockStore.list(OWNER)
    expect(item.id).toBe('acao-123')
    await drainOutbox(OWNER, mockStore)
    expect(mockPost).toHaveBeenCalledWith('/driver-sync/actions', expect.objectContaining({ id: 'acao-123', kind: 'FORM_ANSWER', payload: answer }))
  })

  it('sem arquivos: não persiste nada', async () => {
    await enqueueRouteAction(qc, { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1', payload: {} }, OWNER)
    expect(mockPersist).not.toHaveBeenCalled()
    const [item] = await mockStore.list(OWNER)
    expect(item.files).toEqual([])
  })

  it('falha ao guardar: rejeita, apaga as cópias, não projeta e não pede drenagem', async () => {
    mockPersist.mockRejectedValue(new Error('disco cheio'))
    await expect(enqueueRouteAction(qc, COMPLETION, OWNER)).rejects.toThrow('disco cheio')
    expect(mockDeleteFiles).toHaveBeenCalledWith('uuid-1')
    expect(await mockStore.list(OWNER)).toEqual([])
    expect(qc.getQueryData(['services', 's1'])).toMatchObject({ result: { status: 'IN_ATTENDANCE' } })
    expect(requestOutboxDrain).not.toHaveBeenCalled()
  })
})

describe('handler das ações da rota', () => {
  it('conclusão: sobe as fotos na ordem, troca as URIs pelas chaves (vírgula, como no online) e envia a ação', async () => {
    mockUploadPhotos.mockImplementation(async (uris: string[]) => uris.map(u => `key:${u.split('/').pop()}`))
    mockUploadSignature.mockImplementation(async (uri: string) => `sig:${uri.split('/').pop()}`)
    await enqueueRouteAction(qc, COMPLETION, OWNER)

    const r = await drainOutbox(OWNER, mockStore)

    expect(r).toEqual({ sent: 1, failed: 0, stoppedOnNetwork: false, heldByServer: false })
    expect(mockUploadPhotos).toHaveBeenNthCalledWith(1, ['file://doc/outbox/uuid-1/0.jpg', 'file://doc/outbox/uuid-1/1.jpg'], 's1')
    expect(mockPost).toHaveBeenCalledWith('/driver-sync/actions', {
      id: 'uuid-1',
      kind: 'SERVICE_COMPLETION',
      occurredAt: NOW,
      routingId: 'r1',
      serviceId: 's1',
      baseUpdatedAt: '2026-12-16T11:00:00.000Z',
      payload: {
        notes: 'ok',
        receivedBy: 'Ana',
        // A que já tinha subido antes de cair a rede vem primeiro; depois as locais, na ordem em que foram tiradas.
        photoProof: 'ja-subida,key:0.jpg,key:1.jpg',
        customerSignature: 'sig:2.jpg',
        pickupCompletion: { receivedBy: 'Beto', photoProof: 'key:3.jpg', customerSignature: 'sig:4.jpg' },
      },
    })
  })

  it('insucesso: photoProof vai como lista, como no online', async () => {
    mockUploadPhotos.mockResolvedValue(['k1', 'k2'])
    await enqueueRouteAction(
      qc,
      {
        kind: 'SERVICE_OCCURRENCE',
        routingId: 'r1',
        serviceId: 's1',
        payload: { occurrenceReasonId: 'm1', note: 'fechado' },
        localFiles: [{ field: 'photoProof', uris: ['file://cache/a.jpg', 'file://cache/b.jpg'] }],
      },
      OWNER,
    )
    await drainOutbox(OWNER, mockStore)
    expect(mockPost.mock.calls[0][1].payload).toEqual({ occurrenceReasonId: 'm1', note: 'fechado', photoProof: ['k1', 'k2'] })
  })

  it('ação sem pedido nem arquivo: corpo sem campos vazios', async () => {
    await enqueueRouteAction(qc, { kind: 'ROUTING_START', routingId: 'r1', payload: {} }, OWNER)
    await drainOutbox(OWNER, mockStore)
    expect(mockPost).toHaveBeenCalledWith('/driver-sync/actions', { id: 'uuid-1', kind: 'ROUTING_START', occurredAt: NOW, routingId: 'r1', payload: {} })
    expect(mockUploadPhotos).not.toHaveBeenCalled()
  })

  it.each(['APPLIED', 'MERGED', 'FACT_PREVAILED', 'SAME_RESULT', 'CONFLICT_PENDING', 'SKIPPED'])(
    '%s é sucesso: apaga da fila, invalida as chaves da parada e da rota e tira a marca',
    async outcome => {
      const invalidate = jest.spyOn(qc, 'invalidateQueries')
      mockPost.mockResolvedValue(synced(outcome))
      await enqueueRouteAction(qc, { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1', payload: {} }, OWNER)
      await drainOutbox(OWNER, mockStore)

      expect(await mockStore.list(OWNER)).toEqual([])
      const keys = invalidate.mock.calls.map(c => c[0]?.queryKey)
      expect(keys).toEqual(
        expect.arrayContaining([
          ['services', 's1'],
          ['services', 'routing', 'r1'],
          ['routings', 'r1'],
          ['routings', 'map-data', 'r1'],
          ['routings', 'pending-returns', 'r1'],
          ['routings', 'non-delivered', 'r1'],
        ]),
      )
      expect((qc.getQueryData(['services', 's1']) as { result: object }).result).not.toHaveProperty('__pendingSync')
    },
  )

  it('várias ações na mesma drenagem: relê cada chave uma vez só, no fim', async () => {
    // No aparelho em 18/12/2026, cada uma das 11 ações relia a rota inteira: ~620 GETs em 3,5 min, e o
    // servidor de dev demorava até 41 s para responder o próprio envio da fila.
    const invalidate = jest.spyOn(qc, 'invalidateQueries')
    let invalidacoesDuranteOEnvio = 0
    mockPost.mockImplementation(async () => {
      invalidacoesDuranteOEnvio += invalidate.mock.calls.length
      return synced('APPLIED')
    })
    await enqueueRouteAction(qc, { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1', payload: {} }, OWNER)
    await enqueueRouteAction(qc, { kind: 'SERVICE_ATTENDANCE', routingId: 'r1', serviceId: 's1', payload: {} }, OWNER)
    await enqueueRouteAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1', payload: {} }, OWNER)
    invalidate.mockClear()
    await drainOutbox(OWNER, mockStore)

    expect(mockPost).toHaveBeenCalledTimes(3)
    expect(invalidacoesDuranteOEnvio).toBe(0)
    const keys = invalidate.mock.calls.map(c => JSON.stringify(c[0]?.queryKey))
    expect(keys.filter(k => k === JSON.stringify(['routings', 'r1']))).toHaveLength(1)
    expect(new Set(keys).size).toBe(keys.length)
    expect((qc.getQueryData(['services', 's1']) as { result: object }).result).not.toHaveProperty('__pendingSync')
  })

  it('conclusão e insucesso também invalidam o dinheiro, como no online', async () => {
    const invalidate = jest.spyOn(qc, 'invalidateQueries')
    await enqueueRouteAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1', payload: {} }, OWNER)
    await drainOutbox(OWNER, mockStore)
    const keys = invalidate.mock.calls.map(c => c[0]?.queryKey)
    expect(keys).toEqual(expect.arrayContaining([['wallet'], ['finance']]))
  })

  it('início e fim de rota invalidam a lista de rotas', async () => {
    const invalidate = jest.spyOn(qc, 'invalidateQueries')
    await enqueueRouteAction(qc, { kind: 'ROUTING_START', routingId: 'r1', payload: {} }, OWNER)
    await drainOutbox(OWNER, mockStore)
    expect(invalidate.mock.calls.map(c => c[0]?.queryKey)).toEqual(expect.arrayContaining([['routings', 'my-routings']]))
  })

  it('REJECTED: a fila marca FAILED com a mensagem do back e segue para o próximo', async () => {
    mockPost
      .mockResolvedValueOnce(synced('REJECTED', { message: 'Parada não pertence à sua rota.' }))
      .mockResolvedValueOnce(synced('APPLIED'))
    await enqueueRouteAction(qc, { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1', payload: {} }, OWNER)
    await enqueueRouteAction(qc, { kind: 'ROUTING_START', routingId: 'r1', payload: {} }, OWNER)

    const r = await drainOutbox(OWNER, mockStore)

    expect(r).toEqual({ sent: 1, failed: 1, stoppedOnNetwork: false, heldByServer: false })
    const [failed] = await mockStore.list(OWNER)
    expect(failed).toMatchObject({ id: 'uuid-1', status: 'FAILED', lastError: 'Parada não pertence à sua rota.' })
    // Recusada, a projeção sai: o que vale é o servidor.
    expect((qc.getQueryData(['services', 's1']) as { result: object }).result).not.toHaveProperty('__pendingSync')
  })

  it('REJECTED sem mensagem: a frase genérica', async () => {
    mockPost.mockResolvedValue(synced('REJECTED'))
    await enqueueRouteAction(qc, { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1', payload: {} }, OWNER)
    await drainOutbox(OWNER, mockStore)
    const [failed] = await mockStore.list(OWNER)
    expect(failed.lastError).toBe('Não foi possível enviar.')
  })

  it('IN_FLIGHT: fica PENDING, conta a tentativa e segura a rota (outra requisição ainda está aplicando)', async () => {
    mockPost.mockResolvedValue(synced('IN_FLIGHT'))
    await enqueueRouteAction(qc, { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1', payload: {} }, OWNER)
    await enqueueRouteAction(qc, { kind: 'ROUTING_START', routingId: 'r1', payload: {} }, OWNER)

    const r = await drainOutbox(OWNER, mockStore)

    expect(r).toMatchObject({ stoppedOnNetwork: false, heldByServer: true })
    expect(mockPost).toHaveBeenCalledTimes(1)
    const [first] = await mockStore.list(OWNER)
    expect(first).toMatchObject({ id: 'uuid-1', status: 'PENDING', attempts: 1 })
    expect(qc.getQueryData(['services', 's1'])).toMatchObject({ result: { __pendingSync: true } })
  })

  it('sem rede no upload: fica PENDING e nada é enviado', async () => {
    mockUploadPhotos.mockRejectedValue({ error: { code: 'AU-000', message: 'Sem conexão' } })
    await enqueueRouteAction(qc, COMPLETION, OWNER)
    const r = await drainOutbox(OWNER, mockStore)
    expect(r.stoppedOnNetwork).toBe(true)
    expect(mockPost).not.toHaveBeenCalled()
    const [item] = await mockStore.list(OWNER)
    expect(item.status).toBe('PENDING')
  })

  it('foto que sumiu do aparelho: FAILED com a frase do motorista, sem subir nada, e a fila segue', async () => {
    mockFileInfo.mockImplementation(async (uri: string) => ({ exists: !uri.endsWith('/1.jpg') }))
    await enqueueRouteAction(qc, COMPLETION, OWNER)
    await enqueueRouteAction(qc, { kind: 'ROUTING_START', routingId: 'r1', payload: {} }, OWNER)

    const r = await drainOutbox(OWNER, mockStore)

    expect(r).toEqual({ sent: 1, failed: 1, stoppedOnNetwork: false, heldByServer: false })
    expect(mockUploadPhotos).not.toHaveBeenCalled()
    expect(mockUploadSignature).not.toHaveBeenCalled()
    expect(mockPost.mock.calls.map(c => c[1].kind)).toEqual(['ROUTING_START'])
    const [failed] = await mockStore.list(OWNER)
    expect(failed).toMatchObject({ id: 'uuid-1', status: 'FAILED', lastError: 'A foto não está mais no aparelho.' })
    expect((qc.getQueryData(['services', 's1']) as { result: object }).result).not.toHaveProperty('__pendingSync')
  })

  it('erro ao consultar o arquivo conta como arquivo sumido', async () => {
    mockFileInfo.mockRejectedValue(new Error('EACCES'))
    await enqueueRouteAction(qc, COMPLETION, OWNER)
    await drainOutbox(OWNER, mockStore)
    const [failed] = await mockStore.list(OWNER)
    expect(failed).toMatchObject({ status: 'FAILED', lastError: 'A foto não está mais no aparelho.' })
  })

  it.each([
    ['foto', () => mockUploadPhotos],
    ['assinatura', () => mockUploadSignature],
  ])('recusa do upload da %s (4xx): FAILED com frase em português, não o texto cru do endpoint', async (_label, mockOf) => {
    mockUploadPhotos.mockResolvedValue(['k'])
    mockUploadSignature.mockResolvedValue('s')
    mockOf().mockRejectedValue({ response: { status: 400 }, error: { message: 'Invalid file type' } })
    await enqueueRouteAction(qc, COMPLETION, OWNER)
    await drainOutbox(OWNER, mockStore)
    expect(mockPost).not.toHaveBeenCalled()
    const [failed] = await mockStore.list(OWNER)
    expect(failed).toMatchObject({ status: 'FAILED', lastError: 'Não foi possível enviar a foto.' })
  })

  it('5xx no upload: fica PENDING (tenta de novo depois)', async () => {
    mockUploadPhotos.mockRejectedValue({ response: { status: 502 }, error: { message: 'Bad Gateway' } })
    await enqueueRouteAction(qc, COMPLETION, OWNER)
    const r = await drainOutbox(OWNER, mockStore)
    expect(r).toMatchObject({ stoppedOnNetwork: false, heldByServer: true })
    const [item] = await mockStore.list(OWNER)
    expect(item).toMatchObject({ status: 'PENDING', attempts: 1 })
  })

  it('400 do envelope (recusa definitiva fora do sync): FAILED com a mensagem e a projeção sai', async () => {
    mockPost.mockRejectedValue({ response: { status: 400 }, error: { message: 'occurredAt deve ser ISO 8601 com fuso.' } })
    await enqueueRouteAction(qc, { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1', payload: {} }, OWNER)
    await drainOutbox(OWNER, mockStore)
    const [item] = await mockStore.list(OWNER)
    expect(item).toMatchObject({ status: 'FAILED', lastError: 'occurredAt deve ser ISO 8601 com fuso.' })
    expect((qc.getQueryData(['services', 's1']) as { result: object }).result).not.toHaveProperty('__pendingSync')
  })

  it('CONFLICT_PENDING grava o aviso com o código da parada', async () => {
    mockPost.mockResolvedValue(synced('CONFLICT_PENDING', { message: 'Pedido cancelado pela central.' }))
    await enqueueRouteAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1', payload: {} }, OWNER)
    await drainOutbox(OWNER, mockStore)
    expect(await listSyncNotices(OWNER)).toEqual([
      { id: 'uuid-1:CONFLICT', kind: 'CONFLICT', serviceId: 's1', routingId: 'r1', stopCode: 'P-7', createdAt: Date.parse(NOW) },
    ])
  })

  it('codeMismatch grava o aviso de código que não confere (mesmo aplicado)', async () => {
    mockPost.mockResolvedValue(synced('APPLIED', { codeMismatch: true }))
    await enqueueRouteAction(qc, { kind: 'SERVICE_ATTENDANCE', routingId: 'r1', serviceId: 's1', payload: { pickupCode: '12345' } }, OWNER)
    await drainOutbox(OWNER, mockStore)
    expect(await listSyncNotices(OWNER)).toEqual([expect.objectContaining({ id: 'uuid-1:CODE_MISMATCH', kind: 'CODE_MISMATCH', stopCode: 'P-7' })])
  })

  it('resolução do operador grava o aviso RESOLVED com a decisão', async () => {
    mockPost.mockResolvedValue(synced('CONFLICT_PENDING', { resolution: 'KEEP_DRIVER' }))
    await enqueueRouteAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1', payload: {} }, OWNER)
    await drainOutbox(OWNER, mockStore)
    const notices = await listSyncNotices(OWNER)
    expect(notices.map(n => n.kind)).toEqual(['RESOLVED'])
    expect(notices[0]).toMatchObject({ resolution: 'KEEP_DRIVER', serviceId: 's1' })
  })

  it('APPLIED sem código divergente não grava aviso', async () => {
    await enqueueRouteAction(qc, { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1', payload: {} }, OWNER)
    await drainOutbox(OWNER, mockStore)
    expect(await listSyncNotices(OWNER)).toEqual([])
  })
})
