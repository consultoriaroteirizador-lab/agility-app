import { onlineManager } from '@tanstack/react-query'

import { erroDeRede } from '@/api/apiErrorMessage'

/**
 * Registra uma falha de conexão (socket ou busca). Sem internet, ou quando a request não teve resposta, a falha é
 * esperada e se repete a cada nova tentativa de reconectar: vai só para o log do Metro (`console.log`), sem LogBox.
 * Com internet e resposta do servidor, é defeito de verdade: `console.error`, como antes.
 */
/**
 * Falha de transporte do socket.io: a conexão não chegou ao servidor (sem rede, sinal fraco). Recusa do servidor
 * (token, tenant) chega com outra mensagem e continua no LogBox.
 */
const TRANSPORTE_DO_SOCKET = /^(websocket error|xhr poll error|xhr post error|timeout|transport (close|error))$/i

function falhaDeTransporte(erro: unknown): boolean {
  const msg = erro instanceof Error ? erro.message : typeof erro === 'string' ? erro : ''
  return TRANSPORTE_DO_SOCKET.test(msg.trim())
}

export function logDeFalha(mensagem: string, erro?: unknown): void {
  const esperada = !onlineManager.isOnline() || erroDeRede(erro) || falhaDeTransporte(erro)
  const detalhe = erro instanceof Error ? erro.message : erro
  ;(esperada ? console.log : console.error)(mensagem, detalhe)
}
