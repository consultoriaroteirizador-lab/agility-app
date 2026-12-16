import { QueryClient, dehydrate, hydrate } from '@tanstack/react-query'

import { createMemoryOutboxStore } from '@/services/outbox/memoryOutboxStore'
import type { OutboxStore } from '@/services/outbox/outboxTypes'

import {
  applyLocalAction,
  settleRouteAction,
  trackPendingRouteAction,
  watchPendingRouteActions,
  type RouteActionKind,
} from '../localProjection'

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

function seedRoute(qc: QueryClient) {
  qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'ASSIGNED', identificationCode: 'P-1' } })
  qc.setQueryData(['services', 'routing', 'r1'], {
    result: [
      { id: 's1', status: 'ASSIGNED' },
      { id: 's2', status: 'ASSIGNED' },
    ],
  })
  qc.setQueryData(['routings', 'r1'], { result: { id: 'r1', status: 'ASSIGNED' } })
  qc.setQueryData(['routings', 'my-routings', undefined], { result: [{ id: 'r1', status: 'ASSIGNED' }, { id: 'r2', status: 'ASSIGNED' }] })
  qc.setQueryData(['routings', 'map-data', 'r1'], {
    result: { id: 'r1', status: 'ASSIGNED', services: [{ id: 's1', status: 'ASSIGNED' }, { id: 's2', status: 'ASSIGNED' }] },
  })
}

type Entity = { id: string; status: string; __pendingSync?: boolean }

/** Os booleanos que o back calcula a partir do status, como a projeção os reescreve. */
const svcFlags = (status: string) => ({
  isPending: status === 'PENDING',
  isAssigned: status === 'ASSIGNED',
  isInProgress: status === 'IN_PROGRESS',
  isInAttendance: status === 'IN_ATTENDANCE',
  isCompleted: status === 'COMPLETED',
  isFailed: status === 'FAILED',
})
const rtFlags = (status: string) => ({
  isDraft: status === 'DRAFT',
  isOptimized: status === 'OPTIMIZED',
  isPendingAssignment: status === 'PENDING_ASSIGNMENT',
  isBroadcasting: status === 'BROADCASTING',
  isAssigned: status === 'ASSIGNED',
  isInProgress: status === 'IN_PROGRESS',
  isCompleted: status === 'COMPLETED',
})
const one = (qc: QueryClient, key: unknown[]) => (qc.getQueryData(key) as { result: Entity }).result
const list = (qc: QueryClient, key: unknown[]) => (qc.getQueryData(key) as { result: Entity[] }).result
const mapData = (qc: QueryClient) => (qc.getQueryData(['routings', 'map-data', 'r1']) as { result: Entity & { services: Entity[] } }).result

describe('applyLocalAction: a projeção de cada tipo', () => {
  let qc: QueryClient
  beforeEach(() => {
    qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
    seedRoute(qc)
  })
  afterEach(() => qc.clear())

  it.each<[RouteActionKind, string]>([
    ['SERVICE_START', 'IN_PROGRESS'],
    ['SERVICE_ATTENDANCE', 'IN_ATTENDANCE'],
    ['SERVICE_COMPLETION', 'COMPLETED'],
    ['SERVICE_OCCURRENCE', 'FAILED'],
  ])('%s → parada %s, na parada, na lista da rota e no mapa, com __pendingSync', (kind, status) => {
    applyLocalAction(qc, { kind, routingId: 'r1', serviceId: 's1' })
    expect(one(qc, ['services', 's1'])).toEqual({ id: 's1', status, identificationCode: 'P-1', ...svcFlags(status), __pendingSync: true })
    expect(list(qc, ['services', 'routing', 'r1'])).toEqual([
      { id: 's1', status, ...svcFlags(status), __pendingSync: true },
      { id: 's2', status: 'ASSIGNED' },
    ])
    expect(mapData(qc).services[0]).toEqual({ id: 's1', status, ...svcFlags(status), __pendingSync: true })
    expect(mapData(qc).services[1]).toEqual({ id: 's2', status: 'ASSIGNED' })
    // A rota não muda
    expect(one(qc, ['routings', 'r1'])).toEqual({ id: 'r1', status: 'ASSIGNED' })
  })

  it.each<[RouteActionKind, string]>([
    ['ROUTING_START', 'IN_PROGRESS'],
    ['ROUTING_COMPLETE', 'COMPLETED'],
  ])('%s → rota %s, na rota, na lista de rotas e no mapa', (kind, status) => {
    applyLocalAction(qc, { kind, routingId: 'r1' })
    expect(one(qc, ['routings', 'r1'])).toEqual({ id: 'r1', status, ...rtFlags(status), __pendingSync: true })
    expect(list(qc, ['routings', 'my-routings', undefined])).toEqual([
      { id: 'r1', status, ...rtFlags(status), __pendingSync: true },
      { id: 'r2', status: 'ASSIGNED' },
    ])
    expect(mapData(qc)).toMatchObject({ status, ...rtFlags(status) })
    expect(one(qc, ['services', 's1']).status).toBe('ASSIGNED')
  })

  it.each<RouteActionKind>(['LINE_CHECK', 'FORM_ANSWER'])('%s da parada só marca a parada, sem mudar o status', kind => {
    applyLocalAction(qc, { kind, routingId: 'r1', serviceId: 's1' })
    expect(one(qc, ['services', 's1'])).toMatchObject({ status: 'ASSIGNED', __pendingSync: true })
  })

  it('formulário da rota (sem parada) marca a rota', () => {
    applyLocalAction(qc, { kind: 'FORM_ANSWER', routingId: 'r1' })
    expect(one(qc, ['routings', 'r1'])).toEqual({ id: 'r1', status: 'ASSIGNED', __pendingSync: true })
  })

  it('não volta uma parada já mais adiante (o início não desfaz a conclusão) nem mexe em cancelada', () => {
    qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'COMPLETED' } })
    applyLocalAction(qc, { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1' })
    expect(one(qc, ['services', 's1'])).toEqual({ id: 's1', status: 'COMPLETED', __pendingSync: true })

    qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'CANCELED' } })
    applyLocalAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1' })
    expect(one(qc, ['services', 's1']).status).toBe('CANCELED')
  })

  it('não toca em outra parada nem em chave que não é a parada (tentativas)', () => {
    qc.setQueryData(['services', 's9'], { result: { id: 's9', status: 'ASSIGNED' } })
    qc.setQueryData(['services', 's1', 'attempts'], { result: [{ id: 's1', status: 'ASSIGNED' }] })
    qc.setQueryData(['services', 'routing', 'r2'], { result: [{ id: 's1', status: 'ASSIGNED' }] })
    applyLocalAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1' })
    expect(one(qc, ['services', 's9']).status).toBe('ASSIGNED')
    expect(list(qc, ['services', 's1', 'attempts'])[0].status).toBe('ASSIGNED')
    // A mesma parada noutra lista de rota também é a mesma parada: projeta (o id é o mesmo pedido).
    expect(list(qc, ['services', 'routing', 'r2'])[0].status).toBe('COMPLETED')
  })

  it('os booleanos do back acompanham o status projetado; isCanceled não é tocado', () => {
    qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'IN_ATTENDANCE', ...svcFlags('IN_ATTENDANCE'), isCanceled: false } })
    applyLocalAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1' })
    expect(one(qc, ['services', 's1'])).toEqual({ id: 's1', status: 'COMPLETED', ...svcFlags('COMPLETED'), isCanceled: false, __pendingSync: true })
  })

  it('status do servidor mais adiante ou cancelado: os booleanos dele ficam como vieram', () => {
    qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'COMPLETED', ...svcFlags('COMPLETED') } })
    applyLocalAction(qc, { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1' })
    expect(one(qc, ['services', 's1'])).toEqual({ id: 's1', status: 'COMPLETED', ...svcFlags('COMPLETED'), __pendingSync: true })

    qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'CANCELED', ...svcFlags('CANCELED'), isCanceled: true } })
    applyLocalAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1' })
    expect(one(qc, ['services', 's1'])).toEqual({ id: 's1', status: 'CANCELED', ...svcFlags('CANCELED'), isCanceled: true, __pendingSync: true })
  })

  it('rota ainda em oferta no cache (BROADCASTING) e início projetado: nenhum booleano de antes fica ligado', () => {
    qc.setQueryData(['routings', 'r1'], { result: { id: 'r1', status: 'BROADCASTING', ...rtFlags('BROADCASTING'), isCancelled: false } })
    applyLocalAction(qc, { kind: 'ROUTING_START', routingId: 'r1' })
    const rota = one(qc, ['routings', 'r1'])
    expect(rota).toEqual({ id: 'r1', status: 'IN_PROGRESS', ...rtFlags('IN_PROGRESS'), isCancelled: false, __pendingSync: true })
    expect((rota as Record<string, unknown>).isBroadcasting).toBe(false)
  })

  it('reaplicar a mesma ação não troca a referência (sem laço com o observador)', () => {
    applyLocalAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1' })
    const before = qc.getQueryData(['services', 's1'])
    applyLocalAction(qc, { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1' })
    expect(qc.getQueryData(['services', 's1'])).toBe(before)
  })

  it('chave sem dado no cache: não cria nada', () => {
    const empty = new QueryClient()
    applyLocalAction(empty, { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1' })
    expect(empty.getQueryData(['services', 's1'])).toBeUndefined()
    empty.clear()
  })
})

describe('watchPendingRouteActions: a projeção sobrevive ao dado do servidor enquanto a ação está na fila', () => {
  let qc: QueryClient
  let store: OutboxStore
  let stop: () => void
  beforeEach(() => {
    qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
    store = createMemoryOutboxStore()
  })
  afterEach(() => {
    stop?.()
    qc.clear()
  })

  async function enqueue(id: string, kind: RouteActionKind, serviceId?: string) {
    await store.enqueue({ id, kind, owner: 't:u', files: [], payload: { kind, routingId: 'r1', serviceId, occurredAt: 'x', payload: {} } })
  }

  it('item PENDING + dado do servidor com o status antigo → o cache continua com o projetado; enviado, o servidor vence', async () => {
    await enqueue('a1', 'SERVICE_COMPLETION', 's1')
    stop = watchPendingRouteActions(qc, 't:u', store)
    await flush()

    // Refetch ao reconectar, correndo com a drenagem: o servidor ainda não sabe da conclusão.
    await qc.fetchQuery({ queryKey: ['services', 's1'], queryFn: async () => ({ result: { id: 's1', status: 'IN_ATTENDANCE' } }) })
    expect(one(qc, ['services', 's1'])).toEqual({ id: 's1', status: 'COMPLETED', ...svcFlags('COMPLETED'), __pendingSync: true })

    qc.setQueryData(['services', 'routing', 'r1'], { result: [{ id: 's1', status: 'IN_ATTENDANCE' }] })
    expect(list(qc, ['services', 'routing', 'r1'])[0]).toEqual({ id: 's1', status: 'COMPLETED', ...svcFlags('COMPLETED'), __pendingSync: true })

    await store.markSent('a1')
    await flush()
    await qc.fetchQuery({ queryKey: ['services', 's1'], queryFn: async () => ({ result: { id: 's1', status: 'CANCELED' } }), staleTime: 0 })
    expect(one(qc, ['services', 's1'])).toEqual({ id: 's1', status: 'CANCELED' })
  })

  it('várias ações da mesma parada: vale a última, na ordem da fila', async () => {
    await enqueue('a1', 'SERVICE_START', 's1')
    await enqueue('a2', 'SERVICE_ATTENDANCE', 's1')
    stop = watchPendingRouteActions(qc, 't:u', store)
    await flush()
    qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'ASSIGNED' } })
    expect(one(qc, ['services', 's1']).status).toBe('IN_ATTENDANCE')
  })

  it('dado restaurado do aparelho (já no cache ao começar): recebe a projeção ao carregar a fila', async () => {
    qc.setQueryData(['routings', 'r1'], { result: { id: 'r1', status: 'ASSIGNED' } })
    await enqueue('a1', 'ROUTING_START')
    stop = watchPendingRouteActions(qc, 't:u', store)
    await flush()
    expect(one(qc, ['routings', 'r1'])).toEqual({ id: 'r1', status: 'IN_PROGRESS', ...rtFlags('IN_PROGRESS'), __pendingSync: true })
  })

  /** O disco tinha `data`; a query já existe vazia (o useQuery montou antes de o persister terminar de ler). */
  function restoreInto(target: QueryClient, key: unknown[], data: unknown) {
    const disk = new QueryClient()
    disk.setQueryData(key, data)
    const state = dehydrate(disk)
    disk.clear()
    target.getQueryCache().build(target, { queryKey: key })
    hydrate(target, state)
  }

  it('restauração do disco numa query que já existe vazia (setState): reaplica enquanto o item está PENDING', async () => {
    await enqueue('a1', 'SERVICE_COMPLETION', 's1')
    stop = watchPendingRouteActions(qc, 't:u', store)
    await flush()
    restoreInto(qc, ['services', 's1'], { result: { id: 's1', status: 'IN_ATTENDANCE' } })
    expect(one(qc, ['services', 's1'])).toEqual({ id: 's1', status: 'COMPLETED', ...svcFlags('COMPLETED'), __pendingSync: true })
  })

  it('restauração do disco com marca de um item já enviado: a marca sai', async () => {
    stop = watchPendingRouteActions(qc, 't:u', store)
    await flush()
    restoreInto(qc, ['services', 's1'], { result: { id: 's1', status: 'COMPLETED', __pendingSync: true } })
    expect(one(qc, ['services', 's1'])).toEqual({ id: 's1', status: 'COMPLETED' })
  })

  it('FAILED e outro dono não projetam', async () => {
    await enqueue('a1', 'SERVICE_COMPLETION', 's1')
    await store.markFailed('a1', 'Parada não pertence à sua rota.')
    await store.enqueue({ id: 'b1', kind: 'SERVICE_START', owner: 't:outro', files: [], payload: { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1', payload: {} } })
    stop = watchPendingRouteActions(qc, 't:u', store)
    await flush()
    qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'ASSIGNED' } })
    expect(one(qc, ['services', 's1'])).toEqual({ id: 's1', status: 'ASSIGNED' })
  })

  it('settleRouteAction (envio concluído): tira a marca na hora e para de projetar, mesmo antes de a fila apagar a linha', async () => {
    await enqueue('a1', 'SERVICE_COMPLETION', 's1')
    stop = watchPendingRouteActions(qc, 't:u', store)
    await flush()
    qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'IN_PROGRESS' } })
    expect(one(qc, ['services', 's1']).__pendingSync).toBe(true)

    settleRouteAction(qc, 'a1')
    expect(one(qc, ['services', 's1'])).toEqual({ id: 's1', status: 'COMPLETED', ...svcFlags('COMPLETED') })

    // Uma releitura da fila (a linha ainda está lá até o markSent) não traz o item de volta.
    await store.bumpAttempt('a1', 'x')
    await flush()
    qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'FAILED' } })
    expect(one(qc, ['services', 's1'])).toEqual({ id: 's1', status: 'FAILED' })
  })

  it('a marca continua enquanto outra ação da mesma parada segue na fila', async () => {
    await enqueue('a1', 'SERVICE_START', 's1')
    await enqueue('a2', 'LINE_CHECK', 's1')
    stop = watchPendingRouteActions(qc, 't:u', store)
    await flush()
    qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'ASSIGNED' } })
    settleRouteAction(qc, 'a1')
    expect(one(qc, ['services', 's1'])).toEqual({ id: 's1', status: 'IN_PROGRESS', ...svcFlags('IN_PROGRESS'), __pendingSync: true })
  })

  it('trackPendingRouteAction: a ação enfileirada agora já é reaplicada sobre o próximo dado do servidor', async () => {
    stop = watchPendingRouteActions(qc, 't:u', store)
    await flush()
    qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'ASSIGNED' } })
    trackPendingRouteAction(qc, 'a1', { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1' })
    expect(one(qc, ['services', 's1']).status).toBe('IN_PROGRESS')
    qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'ASSIGNED' } })
    expect(one(qc, ['services', 's1']).status).toBe('IN_PROGRESS')
  })

  it('parar de observar: o dado do servidor volta a valer como chega', async () => {
    await enqueue('a1', 'SERVICE_START', 's1')
    stop = watchPendingRouteActions(qc, 't:u', store)
    await flush()
    stop()
    qc.setQueryData(['services', 's1'], { result: { id: 's1', status: 'ASSIGNED' } })
    expect(one(qc, ['services', 's1'])).toEqual({ id: 's1', status: 'ASSIGNED' })
  })
})
