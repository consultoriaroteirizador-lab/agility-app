import { onlineManager } from '@tanstack/react-query'
import { randomUUID } from 'expo-crypto'

import { erroDeRede } from '@/api/apiErrorMessage'
import { drenagensEmCurso } from '@/services/outbox/drainOutbox'
import { requestOutboxDrain } from '@/services/outbox/outboxEvents'

import { hasPendingRouteActions } from './localProjection'

/** Frase das ações que precisam do servidor na hora: aceite de oferta, entrega no CD, reabrir parada, troca de equipamento. */
export const SO_COM_INTERNET = 'Disponível só com internet.'

/** O aparelho está sem rede agora (o mesmo estado que pausa as queries do React Query). */
export function semInternet(): boolean {
  return !onlineManager.isOnline()
}

/**
 * A ação da rota vai direto para a fila, sem tentar o caminho online: sem rede, ou com uma ação anterior da mesma
 * rota ainda esperando envio (a ordem do que o motorista fez vale). Com rede e a fila vazia, `false`: online não muda.
 * O enfileiramento pede a drenagem, e a ação nova sai logo atrás das anteriores.
 */
export function vaiParaAFila(routingId?: string | null): boolean {
  return semInternet() || (!!routingId && hasPendingRouteActions(routingId))
}

/** Com rede, o código desta parada só vale conferido pelo servidor, e a fila da rota ainda não esvaziou. */
export const AINDA_ENVIANDO = 'Ainda enviando o que você fez antes nesta rota. Tente de novo em instantes.'
/** Quanto o motorista espera, no máximo, a fila da rota andar antes de ver o aviso acima. */
export const ESPERA_DA_FILA_MS = 10_000

/**
 * Com rede, a ação iria para a fila só por causa de uma ação anterior da mesma rota, mas o código digitado só vale
 * conferido pelo servidor. Pede o envio e espera, no máximo `ms`, a drenagem terminar. Devolve `true` quando a fila
 * da rota esvaziou (quem chama decide de novo com `vaiParaAFila` e segue online, com o servidor conferindo o
 * código) e `false` quando ainda há ação dela esperando (o envio parou por rede ou passou do teto). Nunca manda a
 * ação nova por fora da fila: isso inverteria a ordem.
 */
export async function esperarFilaDaRota(routingId: string, ms: number = ESPERA_DA_FILA_MS): Promise<boolean> {
  if (!hasPendingRouteActions(routingId)) return true
  requestOutboxDrain()
  await aguardarNoMaximo(drenagensEmCurso(), ms)
  return !hasPendingRouteActions(routingId)
}

export type RunOrQueueResult = 'sent' | 'queued'

/**
 * A regra única das ações da rota. Com rede, o caminho de hoje (`send`). Sem rede, com ação anterior da mesma rota
 * na fila (`routingId`), ou quando o caminho de hoje falha sem resposta do servidor (sem internet, timeout), a ação
 * vai para a fila (`queue`) e quem chama segue como em sucesso. Um 4xx ou 5xx é resposta do servidor: relança, e a
 * tela mostra o erro de sempre. Erro ao guardar na fila (disco cheio, sem sessão) também relança.
 *
 * O id da ação (`id`, ou um uuid novo) nasce antes do envio e vai para `send` e para `queue`: o mesmo nos dois
 * caminhos. Quem manda o id ao servidor (o `clientActionId` do formulário) e usa o mesmo como id do item da fila
 * deixa o back reconhecer a repetição quando a chamada online gravou e só a resposta se perdeu.
 */
export async function runOrQueue(
  send: (id: string) => Promise<unknown>,
  queue: (id: string) => Promise<void>,
  routingId?: string | null,
  id: string = randomUUID(),
): Promise<RunOrQueueResult> {
  if (vaiParaAFila(routingId)) {
    await queue(id)
    return 'queued'
  }
  try {
    await send(id)
    return 'sent'
  } catch (error) {
    if (!erroDeRede(error)) throw error
    await queue(id)
    return 'queued'
  }
}

/**
 * Espera `promise` por no máximo `ms`. Para o refetch que só melhora a decisão de navegar: sem rede a query pausa
 * e a promessa só resolveria quando a rede voltasse, travando a tela.
 */
export function aguardarNoMaximo(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms)
    promise.then(
      () => {
        clearTimeout(timer)
        resolve()
      },
      () => {
        clearTimeout(timer)
        resolve()
      },
    )
  })
}

/**
 * A URI aponta para um arquivo no aparelho (foto tirada sem rede), não para uma chave já enviada. Esse arquivo só
 * vai pela fila: ela sobe a foto e troca pela chave antes de enviar a ação.
 */
export function uriNoAparelho(uri: string | null | undefined): uri is string {
  return !!uri && /^(file|content|ph|assets-library|blob):/i.test(uri)
}

/**
 * Para as ações que precisam do servidor na hora (aceite de oferta, entrega no CD, reabrir parada, troca e consulta
 * de equipamento). Sem rede avisa "Disponível só com internet." e devolve `true`: quem chama para ali, sem chamar a
 * API e sem mexer no estado da tela.
 */
export function avisarSeSemInternet(showToast: (toast: { message: string; type: 'error' }) => void): boolean {
  if (!semInternet()) return false
  showToast({ message: SO_COM_INTERNET, type: 'error' })
  return true
}
