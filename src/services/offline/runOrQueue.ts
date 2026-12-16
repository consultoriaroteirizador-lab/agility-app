import { onlineManager } from '@tanstack/react-query'

import { erroDeRede } from '@/api/apiErrorMessage'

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

export type RunOrQueueResult = 'sent' | 'queued'

/**
 * A regra única das ações da rota. Com rede, o caminho de hoje (`send`). Sem rede, com ação anterior da mesma rota
 * na fila (`routingId`), ou quando o caminho de hoje falha sem resposta do servidor (sem internet, timeout), a ação
 * vai para a fila (`queue`) e quem chama segue como em sucesso. Um 4xx ou 5xx é resposta do servidor: relança, e a
 * tela mostra o erro de sempre. Erro ao guardar na fila (disco cheio, sem sessão) também relança.
 */
export async function runOrQueue(
  send: () => Promise<unknown>,
  queue: () => Promise<void>,
  routingId?: string | null,
): Promise<RunOrQueueResult> {
  if (vaiParaAFila(routingId)) {
    await queue()
    return 'queued'
  }
  try {
    await send()
    return 'sent'
  } catch (error) {
    if (!erroDeRede(error)) throw error
    await queue()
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
