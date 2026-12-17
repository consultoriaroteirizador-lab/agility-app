import { onlineManager } from '@tanstack/react-query'

import { erroDeRede } from '@/api/apiErrorMessage'

/**
 * Registra uma falha de conexão (socket ou busca). Sem internet, ou quando a request não teve resposta, a falha é
 * esperada e se repete a cada nova tentativa de reconectar: vai só para o log do Metro (`console.log`), sem LogBox.
 * Com internet e resposta do servidor, é defeito de verdade: `console.error`, como antes.
 */
export function logDeFalha(mensagem: string, erro?: unknown): void {
  const esperada = !onlineManager.isOnline() || erroDeRede(erro)
  const detalhe = erro instanceof Error ? erro.message : erro
  ;(esperada ? console.log : console.error)(mensagem, detalhe)
}
