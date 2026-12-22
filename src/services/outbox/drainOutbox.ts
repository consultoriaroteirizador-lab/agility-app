import { erroDeRede, erroTransitorio, mensagemDaApi } from '@/api/apiErrorMessage'

import { getOutboxStore } from './getOutboxStore'
import { deleteOutboxFiles } from './outboxFiles'
import type { OutboxItem, OutboxKind, OutboxStore } from './outboxTypes'

export type OutboxHandler = (item: OutboxItem) => Promise<void>

export interface DrainResult {
  sent: number
  failed: number
  /** Parou tudo: sem rede ou um status que vale para todos os itens (401, 408, 429). */
  stoppedOnNetwork: boolean
  /** Algum item levou 5xx e ficou na fila segurando só a faixa dele (a rota): vale agendar nova tentativa. */
  heldByServer: boolean
}

const VAZIO: DrainResult = { sent: 0, failed: 0, stoppedOnNetwork: false, heldByServer: false }

const handlers = new Map<OutboxKind, OutboxHandler>()

/**
 * Status que não dizem nada sobre o item: 401 (token vencido; o interceptor rejeita com o 401 original quando o
 * refresh falha por rede ou é recusado), 408 (servidor desistiu de esperar) e 429 (excesso de pedidos).
 */
const STATUS_DE_ESPERA = [401, 408, 429]

/**
 * Vale tentar de novo depois: sem rede, 5xx, ou um dos status de espera. Uma recusa de verdade marca FAILED.
 * Exportada para o handler que precisa saber, antes de relançar, se o item vai ficar na fila.
 */
export function tentarDeNovo(error: unknown): boolean {
  const status = (error as { response?: { status?: unknown } } | undefined)?.response?.status
  return erroTransitorio(error) || (typeof status === 'number' && STATUS_DE_ESPERA.includes(status))
}

/**
 * O erro vale para todos os itens, não só para o que estava saindo: sem rede ou um status de espera. Os outros
 * cairiam no mesmo erro, então a drenagem para. O que sobra de `tentarDeNovo` é o 5xx com resposta, que pode ser
 * do item (bug do servidor com aquele pedido): esse segura só a faixa do item.
 */
function paraTodos(error: unknown): boolean {
  const status = (error as { response?: { status?: unknown } } | undefined)?.response?.status
  return erroDeRede(error) || (typeof status === 'number' && STATUS_DE_ESPERA.includes(status))
}

/**
 * A faixa do item: as ações de uma rota dependem da ordem entre si (início antes da conclusão), então uma presa
 * segura as seguintes da mesma rota, e as outras rotas seguem. Item sem rota (abastecimento) é faixa própria.
 */
function faixaDoItem(item: OutboxItem): string {
  const routingId = (item.payload as { routingId?: unknown } | null | undefined)?.routingId
  return typeof routingId === 'string' && routingId !== '' ? `rota:${routingId}` : `item:${item.id}`
}

export interface OutboxHandlerOptions {
  /**
   * Texto para o motorista quando o servidor recusa o item de vez (ex.: a frase de cada campo de um 400 do DTO,
   * como o formulário mostra). Sem isto, a mensagem da API.
   */
  failureMessage?: (error: unknown) => string
}

const failureMessages = new Map<OutboxKind, (error: unknown) => string>()

export function registerOutboxHandler(kind: OutboxKind, handler: OutboxHandler, options: OutboxHandlerOptions = {}): void {
  handlers.set(kind, handler)
  if (options.failureMessage) failureMessages.set(kind, options.failureMessage)
  else failureMessages.delete(kind)
}

const SEM_ENVIO = 'Não foi possível enviar.'

/**
 * Recusa definitiva decidida no aparelho, com o texto pronto para o motorista (ex.: a foto sumiu do aparelho).
 * Não tem status HTTP, então nunca é "tentar de novo": o item vira FAILED com esta mensagem e a fila segue.
 */
export class OutboxRefusal extends Error {
  constructor(driverMessage: string) {
    super(driverMessage)
    this.name = 'OutboxRefusal'
  }

  /** Marca própria em vez de instanceof: subclasse de Error transpilada pode perder o protótipo. */
  readonly outboxRefusal = true
}

function isOutboxRefusal(error: unknown): error is OutboxRefusal {
  return (error as { outboxRefusal?: unknown } | null | undefined)?.outboxRefusal === true
}

/** Veio do servidor (ou do adapter da API): tem status HTTP ou o `error` que o interceptor monta. */
function erroDaApi(error: unknown): boolean {
  const e = error as { response?: { status?: unknown }; error?: unknown } | null | undefined
  return typeof e?.response?.status === 'number' || (typeof e?.error === 'object' && e.error !== null)
}

/**
 * O texto do FAILED, que o motorista lê no histórico. Erro de fora da API (bug ao montar o envio, arquivo sumido)
 * traria texto técnico, então vira a frase genérica; recusa do servidor usa o texto do tipo, se houver.
 */
function textoDaRecusa(kind: OutboxKind, error: unknown): string {
  if (isOutboxRefusal(error)) return error.message || SEM_ENVIO
  if (!erroDaApi(error)) return SEM_ENVIO
  const doTipo = failureMessages.get(kind)
  if (!doTipo) return mensagemDaApi(error, SEM_ENVIO)
  try {
    return doTipo(error) || SEM_ENVIO
  } catch {
    return SEM_ENVIO
  }
}

// Uma drenagem por dono: dois donos nunca disputam o mesmo item, e a segunda chamada
// do mesmo dono reaproveita a promise em curso em vez de reenviar o que já está no ar.
interface InFlightDrain {
  promise: Promise<DrainResult>
  isCurrent: () => boolean
  /** Outro pedido chegou durante a drenagem: ao terminar, lê a fila de novo. */
  again: boolean
}
const inFlight = new Map<string, InFlightDrain>()

const settledListeners = new Set<() => void>()

/**
 * Chamado ao fim de cada drenagem (com ou sem envio, parada por rede ou não), antes de a promise dela resolver.
 * É onde o handler relê o servidor de uma vez: reler a cada item fazia a sincronização disputar o servidor com
 * as próprias leituras. Devolve a função que desfaz o registro.
 */
export function onDrainSettled(listener: () => void): () => void {
  settledListeners.add(listener)
  return () => {
    settledListeners.delete(listener)
  }
}

function notifyDrainSettled(): void {
  for (const listener of settledListeners) {
    try {
      listener()
    } catch {
      // um ouvinte com defeito não pode travar a fila nem os outros ouvintes
    }
  }
}

/**
 * `presas`: faixas que já levaram 5xx nesta drenagem. É do `drainOutbox` inteiro, não de cada leitura da fila: a
 * releitura (item novo chegou durante o envio) não pode reenviar na hora o que acabou de falhar.
 */
async function run(owner: string, store: OutboxStore, isCurrent: () => boolean, presas: Set<string>): Promise<DrainResult> {
  const result: DrainResult = { ...VAZIO }
  const items = await store.list(owner)

  for (const item of items) {
    // O handler usa o axios compartilhado (token atual): se o dono mudou, não enviar item do anterior.
    if (!isCurrent()) break
    if (item.status !== 'PENDING') continue
    const handler = handlers.get(item.kind)
    // Sem handler o item não é descartado nem marcado: continua PENDING até alguém registrar.
    if (!handler) continue
    const faixa = faixaDoItem(item)
    // Uma ação anterior da mesma rota está presa: esta espera, para não chegar ao servidor fora de ordem.
    if (presas.has(faixa)) continue

    try {
      await handler(item)
    } catch (e) {
      // O dono saiu (ou trocou) durante o envio: o erro pode ser efeito da saída (token apagado → 401), não do
      // item. Não conta tentativa nem marca FAILED; o item segue PENDING para o dono drenar no próximo login.
      if (!isCurrent()) break
      if (tentarDeNovo(e)) {
        if (paraTodos(e)) {
          await store.bumpAttempt(item.id, mensagemDaApi(e, 'Sem conexão.'))
          result.stoppedOnNetwork = true
          break
        }
        // 5xx com resposta: pode ser o servidor com problema só com este item. Antes a fila inteira parava aqui, e
        // um pedido com defeito no servidor segurava para sempre as ações de todas as rotas. Agora só a rota dele
        // espera; nada é descartado (num deploy todo envio leva 5xx, e desistir viraria falha falsa).
        await store.bumpAttempt(item.id, mensagemDaApi(e, 'Erro no servidor.'), { serverError: true })
        presas.add(faixa)
        result.heldByServer = true
        continue
      }
      await store.markFailed(item.id, textoDaRecusa(item.kind, e))
      result.failed++
      continue
    }
    // Sucesso conta mesmo se o dono saiu durante o envio: o servidor já tem o lançamento, e a linha é apagada
    // pelo id (do próprio item), sem tocar em nada do dono novo. Deixá-la só reenviaria no próximo login.
    await store.markSent(item.id)
    await deleteOutboxFiles(item.id).catch(() => undefined)
    result.sent++
  }
  return result
}

/**
 * Espera as drenagens em curso (de qualquer dono) terminarem, inclusive a nova leitura da fila que um pedido feito
 * durante a drenagem marca. Sem drenagem em curso, resolve na hora. Nunca rejeita.
 */
export function drenagensEmCurso(): Promise<void> {
  return Promise.all([...inFlight.values()].map(e => e.promise.catch(() => undefined))).then(() => undefined)
}

export interface DrainOptions {
  /** Consultado antes de cada envio; false interrompe a drenagem sem tocar nos itens restantes. */
  isCurrent?: () => boolean
}

export function drainOutbox(
  owner: string,
  store: OutboxStore = getOutboxStore(),
  opts: DrainOptions = {},
): Promise<DrainResult> {
  const isCurrent = opts.isCurrent ?? (() => true)
  const running = inFlight.get(owner)
  // Drenagem em curso e ainda válida: compartilha. Ela leu a fila ao começar, então o item que entrou depois
  // (a ação feita com rede atrás das que estão saindo) não está na lista dela: marca para ler de novo ao terminar.
  // Se já foi cancelada (logout/unmount), ela vai parar sozinha após o envio em voo; a nova encadeia depois dela
  // para nunca haver dois envios do mesmo dono ao mesmo tempo.
  if (running && running.isCurrent()) {
    running.again = true
    return running.promise
  }
  const previous = running?.promise.catch(() => undefined) ?? Promise.resolve()
  const entry: InFlightDrain = { promise: Promise.resolve({ ...VAZIO }), isCurrent, again: false }
  const runUntilSettled = async (): Promise<DrainResult> => {
    const total: DrainResult = { ...VAZIO }
    const presas = new Set<string>()
    try {
      do {
        entry.again = false
        const r = await run(owner, store, isCurrent, presas)
        total.sent += r.sent
        total.failed += r.failed
        total.stoppedOnNetwork = r.stoppedOnNetwork
        total.heldByServer = total.heldByServer || r.heldByServer
        // Parou por rede: o próximo gatilho (rede voltando, primeiro plano) drena; repetir agora só falharia de novo.
        if (r.stoppedOnNetwork) break
      } while (entry.again && isCurrent())
    } finally {
      notifyDrainSettled()
    }
    return total
  }
  const promise: Promise<DrainResult> = previous
    .then(runUntilSettled)
    .finally(() => {
      if (inFlight.get(owner)?.promise === promise) inFlight.delete(owner)
    })
  entry.promise = promise
  inFlight.set(owner, entry)
  return promise
}
