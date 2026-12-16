import type { Query, QueryClient } from '@tanstack/react-query'

import { KEY_ROUTINGS, KEY_SERVICES } from '@/domain/queryKeys'
import { getOutboxStore } from '@/services/outbox/getOutboxStore'
import { subscribeOutbox } from '@/services/outbox/outboxEvents'
import type { OutboxItem, OutboxKind, OutboxStore } from '@/services/outbox/outboxTypes'

import { NOT_AN_ID } from './routePersistPolicy'

/** As ações da rota que o motorista faz sem rede; uma por endpoint online (o back aplica pelo mesmo método). */
export const ROUTE_ACTION_KINDS = [
  'ROUTING_START',
  'SERVICE_START',
  'SERVICE_ATTENDANCE',
  'LINE_CHECK',
  'FORM_ANSWER',
  'SERVICE_COMPLETION',
  'SERVICE_OCCURRENCE',
  'ROUTING_COMPLETE',
] as const satisfies readonly OutboxKind[]

export type RouteActionKind = (typeof ROUTE_ACTION_KINDS)[number]

export function isRouteActionKind(kind: string): kind is RouteActionKind {
  return (ROUTE_ACTION_KINDS as readonly string[]).includes(kind)
}

/** O que a projeção precisa saber de uma ação: o tipo e onde ela mexe. */
export interface RouteActionTarget {
  kind: RouteActionKind
  routingId: string
  serviceId?: string
}

const SERVICE_STATUS: Partial<Record<RouteActionKind, string>> = {
  SERVICE_START: 'IN_PROGRESS',
  SERVICE_ATTENDANCE: 'IN_ATTENDANCE',
  SERVICE_COMPLETION: 'COMPLETED',
  SERVICE_OCCURRENCE: 'FAILED',
}

const ROUTING_STATUS: Partial<Record<RouteActionKind, string>> = {
  ROUTING_START: 'IN_PROGRESS',
  ROUTING_COMPLETE: 'COMPLETED',
}

/**
 * Ordem do ciclo de vida. A projeção só leva o status para a frente: o dado do servidor que já está mais adiante
 * (a parada concluída enquanto o "A caminho" esperava na fila) não volta atrás. Status fora da lista (cancelado,
 * ou um que o app não conhece) é decisão da central: a projeção não o cobre, só marca a pendência.
 */
const SERVICE_RANK: Record<string, number> = {
  PENDING: 0,
  ASSIGNED: 0,
  IN_PROGRESS: 1,
  IN_ATTENDANCE: 2,
  COMPLETED: 3,
  FAILED: 3,
}

const ROUTING_RANK: Record<string, number> = {
  DRAFT: 0,
  OPTIMIZED: 0,
  PENDING_ASSIGNMENT: 0,
  BROADCASTING: 0,
  ASSIGNED: 0,
  IN_PROGRESS: 1,
  COMPLETED: 2,
}

type Rank = Record<string, number>

/**
 * As telas leem os booleanos que o back calcula a partir do status (`isCompleted`, `isInProgress`...), não só o
 * `status`: a projeção reescreve os dois juntos, com a mesma regra do back (`service.entity` / `routing.entity`).
 * `isCanceled`/`isCancelled` nunca são tocados (a projeção não cobre cancelada).
 */
type Flags = Record<string, boolean>

function serviceFlags(status: string): Flags {
  return {
    isPending: status === 'PENDING',
    isAssigned: status === 'ASSIGNED',
    isInProgress: status === 'IN_PROGRESS',
    isInAttendance: status === 'IN_ATTENDANCE',
    isCompleted: status === 'COMPLETED',
    isFailed: status === 'FAILED',
  }
}

function routingFlags(status: string): Flags {
  // Todos os de status, inclusive os de antes da atribuição: a rota ainda em oferta no cache (BROADCASTING) que
  // recebe o início projetado não pode ficar com `isBroadcasting` ligado. `isCancelled` fica como veio.
  return {
    isDraft: status === 'DRAFT',
    isOptimized: status === 'OPTIMIZED',
    isPendingAssignment: status === 'PENDING_ASSIGNMENT',
    isBroadcasting: status === 'BROADCASTING',
    isAssigned: status === 'ASSIGNED',
    isInProgress: status === 'IN_PROGRESS',
    isCompleted: status === 'COMPLETED',
  }
}

interface Spec {
  rank: Rank
  flags: (status: string) => Flags
}

const SERVICE_SPEC: Spec = { rank: SERVICE_RANK, flags: serviceFlags }
const ROUTING_SPEC: Spec = { rank: ROUTING_RANK, flags: routingFlags }

function rankOf(rank: Rank, status: unknown): number {
  if (status === undefined || status === null) return 0
  return typeof status === 'string' && status in rank ? rank[status] : Number.POSITIVE_INFINITY
}

/** Por entidade: o status alvo (o da última ação que muda status) ou `undefined` (só a marca de pendência). */
interface Effects {
  services: Map<string, string | undefined>
  routings: Map<string, string | undefined>
}

function isRoutingLevel(a: RouteActionTarget): boolean {
  return a.kind === 'ROUTING_START' || a.kind === 'ROUTING_COMPLETE' || !a.serviceId
}

/** As ações em ordem de criação: a última de cada entidade decide o status (início, chegada, conclusão). */
function effectsOf(actions: Iterable<RouteActionTarget>): Effects {
  const services = new Map<string, string | undefined>()
  const routings = new Map<string, string | undefined>()
  for (const a of actions) {
    if (isRoutingLevel(a)) {
      routings.set(a.routingId, ROUTING_STATUS[a.kind] ?? routings.get(a.routingId))
    } else {
      const id = a.serviceId as string
      services.set(id, SERVICE_STATUS[a.kind] ?? services.get(id))
    }
  }
  return { services, routings }
}

type Entity = { id?: unknown; status?: unknown; __pendingSync?: boolean; [flag: string]: unknown }

/** Devolve a MESMA referência quando nada muda: é o que impede o laço com o observador do cache. */
function projectEntity(entity: unknown, effects: Map<string, string | undefined>, spec: Spec, strip: boolean): unknown {
  if (!entity || typeof entity !== 'object') return entity
  const e = entity as Entity
  const id = typeof e.id === 'string' ? e.id : undefined
  if (!id || !effects.has(id)) {
    if (strip && e.__pendingSync !== undefined) {
      const { __pendingSync: _drop, ...rest } = e
      return rest
    }
    return entity
  }
  const target = effects.get(id)
  if (target === undefined || rankOf(spec.rank, e.status) > rankOf(spec.rank, target)) {
    // Só a marca: o status do servidor (mais adiante, cancelado, desconhecido) fica como veio, com os booleanos dele.
    return e.__pendingSync === true ? entity : { ...e, __pendingSync: true }
  }
  const flags = spec.flags(target)
  const same = e.status === target && e.__pendingSync === true && Object.keys(flags).every(k => e[k] === flags[k])
  if (same) return entity
  return { ...e, status: target, ...flags, __pendingSync: true }
}

function projectList(list: unknown, effects: Map<string, string | undefined>, spec: Spec, strip: boolean): unknown {
  if (!Array.isArray(list)) return list
  let changed = false
  const next = list.map(item => {
    const projected = projectEntity(item, effects, spec, strip)
    if (projected !== item) changed = true
    return projected
  })
  return changed ? next : list
}

/** O cache guarda o envelope da API (`{ result }`): projeta o `result` e mantém o resto. */
function withResult(data: unknown, project: (result: unknown) => unknown): unknown {
  if (!data || typeof data !== 'object' || !('result' in data)) return data
  const envelope = data as { result: unknown }
  const result = project(envelope.result)
  return result === envelope.result ? data : { ...envelope, result }
}

const isId = (part: unknown): part is string => typeof part === 'string' && !NOT_AN_ID.has(part)

/**
 * As chaves que a tela da rota lê e que carregam status: a parada, as paradas da rota, a rota, a lista de rotas
 * do motorista e o mapa (pinos e a trava do "Cheguei no retorno"). As mesmas de `routeStopChangedKeys` que têm status.
 */
function projectQueryData(key: readonly unknown[], data: unknown, effects: Effects, strip: boolean): unknown {
  const [root, second, third] = key
  if (root === KEY_SERVICES) {
    if (key.length === 2 && isId(second)) {
      return withResult(data, r => ((r as Entity | null)?.id === second ? projectEntity(r, effects.services, SERVICE_SPEC, strip) : r))
    }
    if (key.length === 3 && second === 'routing') return withResult(data, r => projectList(r, effects.services, SERVICE_SPEC, strip))
    return data
  }
  if (root === KEY_ROUTINGS) {
    if (key.length === 2 && isId(second)) {
      return withResult(data, r => ((r as Entity | null)?.id === second ? projectEntity(r, effects.routings, ROUTING_SPEC, strip) : r))
    }
    if (second === 'my-routings') return withResult(data, r => projectList(r, effects.routings, ROUTING_SPEC, strip))
    if (second === 'map-data' && key.length === 3 && isId(third)) {
      return withResult(data, r => {
        if (!r || typeof r !== 'object') return r
        const map = r as Entity & { services?: unknown }
        const routing = map.id === third ? (projectEntity(map, effects.routings, ROUTING_SPEC, strip) as typeof map) : map
        const services = projectList(map.services, effects.services, SERVICE_SPEC, strip)
        if (routing === map && services === map.services) return r
        return { ...routing, services }
      })
    }
  }
  return data
}

function isRouteQuery(key: readonly unknown[]): boolean {
  return key[0] === KEY_SERVICES || key[0] === KEY_ROUTINGS
}

/** Reentrância: o `setQueryData` da projeção dispara o próprio observador do cache. */
let applying = false

function projectQuery(qc: QueryClient, query: Query, effects: Effects, strip: boolean): void {
  const data = query.state.data
  if (data === undefined) return
  const next = projectQueryData(query.queryKey, data, effects, strip)
  if (next === data) return
  applying = true
  try {
    qc.setQueryData(query.queryKey, next)
  } finally {
    applying = false
  }
}

function projectCache(qc: QueryClient, effects: Effects, strip: boolean): void {
  for (const query of qc.getQueryCache().findAll({ predicate: q => isRouteQuery(q.queryKey) })) {
    projectQuery(qc, query, effects, strip)
  }
}

/**
 * Mostra a ação no cache como se o servidor já a tivesse aplicado, para o wizard seguir sem rede: a parada
 * fica "a caminho", "em atendimento", concluída ou com insucesso; a rota, iniciada ou concluída. A entidade
 * ganha `__pendingSync: true` (a tela mostra "Aguardando envio"). Chave sem dado no cache fica como está.
 */
export function applyLocalAction(qc: QueryClient, a: RouteActionTarget): void {
  projectCache(qc, effectsOf([a]), false)
}

// ── Pendências: o que ainda está na fila, reaplicado sobre o dado novo do servidor ──────────────────────────

/** id do item → alvo, na ordem da fila (createdAt). Só PENDING do dono observado. */
let pending = new Map<string, RouteActionTarget>()
/** Itens que o handler já resolveu (enviado ou recusado) e que a fila ainda não apagou ou marcou. */
const settled = new Set<string>()
let watchedClient: QueryClient | null = null
let loaded = false

function currentEffects(): Effects {
  return effectsOf(pending.values())
}

/**
 * O dono tem ação desta rota ainda esperando envio (PENDING; FAILED não conta). Com rede, a ação nova vai para a
 * fila atrás dela: o back aplica na ordem em que chega, e "Concluir rota" online antes da conclusão da parada que
 * está na fila fecharia a rota com distância, CO2 e tentativas erradas.
 */
export function hasPendingRouteActions(routingId: string): boolean {
  for (const a of pending.values()) if (a.routingId === routingId) return true
  return false
}

/** A ação que acabou de entrar na fila: projeta agora e passa a reaplicar sobre o dado do servidor. */
export function trackPendingRouteAction(qc: QueryClient, itemId: string, a: RouteActionTarget): void {
  settled.delete(itemId)
  pending.set(itemId, { kind: a.kind, routingId: a.routingId, serviceId: a.serviceId })
  applyLocalAction(qc, a)
}

/**
 * O servidor respondeu de vez (aplicou, juntou, recusou): o item para de ser reaplicado já, sem esperar a fila
 * apagar a linha, e a marca de pendência sai das entidades que não têm outra ação na fila. O status projetado
 * fica até o refetch que o handler dispara; aí vale o do servidor.
 */
export function settleRouteAction(qc: QueryClient, itemId: string): void {
  pending.delete(itemId)
  settled.add(itemId)
  projectCache(qc, currentEffects(), true)
}

function targetOf(item: OutboxItem): RouteActionTarget | null {
  if (!isRouteActionKind(item.kind)) return null
  const p = item.payload as { routingId?: unknown; serviceId?: unknown } | null
  if (!p || typeof p.routingId !== 'string') return null
  return { kind: item.kind, routingId: p.routingId, serviceId: typeof p.serviceId === 'string' ? p.serviceId : undefined }
}

/**
 * Enquanto o dono tem ações da rota PENDING na fila, todo dado do servidor que chega numa chave da rota (o
 * refetch ao reconectar correndo com a drenagem, o polling, a restauração do disco) recebe a projeção por cima.
 * Quando o item sai da fila, o servidor vence. Devolve a função que para de observar.
 */
export function watchPendingRouteActions(qc: QueryClient, owner: string, store: OutboxStore = getOutboxStore()): () => void {
  let active = true
  let seq = 0
  watchedClient = qc
  loaded = false
  pending = new Map()

  const reload = async () => {
    const mine = ++seq
    let items: OutboxItem[]
    try {
      items = await store.list(owner)
    } catch {
      return
    }
    // Uma releitura mais nova já foi pedida (a fila mudou de novo): esta lista pode estar velha.
    if (!active || mine !== seq) return
    const next = new Map<string, RouteActionTarget>()
    for (const item of items) {
      if (item.status !== 'PENDING' || settled.has(item.id)) continue
      const target = targetOf(item)
      if (target) next.set(item.id, target)
    }
    const listed = new Set(items.map(i => i.id))
    for (const id of [...settled]) if (!listed.has(id)) settled.delete(id)
    pending = next
    loaded = true
    projectCache(qc, currentEffects(), true)
  }

  const unsubscribeOutbox = subscribeOutbox(() => {
    void reload()
  })
  const unsubscribeCache = qc.getQueryCache().subscribe(event => {
    if (!active || !loaded || applying) return
    // `setState`: a restauração do disco (`hydrate`) escreve assim numa query que já existe (o useQuery a criou
    // vazia enquanto o persister ainda lia o disco). O guard `applying` continua impedindo o laço.
    const isNewData =
      (event.type === 'updated' && (event.action.type === 'success' || event.action.type === 'setState')) || event.type === 'added'
    if (!isNewData || !isRouteQuery(event.query.queryKey)) return
    projectQuery(qc, event.query, currentEffects(), true)
  })
  void reload()

  return () => {
    active = false
    unsubscribeOutbox()
    unsubscribeCache()
    if (watchedClient === qc) {
      watchedClient = null
      loaded = false
      pending = new Map()
      settled.clear()
    }
  }
}
