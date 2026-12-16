import type { DefaultError } from '@tanstack/react-query'

import { erroDeRede, erroDeTimeout } from '@/api/apiErrorMessage'

const MAX_TENTATIVAS = 3

/**
 * `retry` das queries: tenta de novo só quando a busca caiu por falta de rede (sem resposta, fora timeout).
 *
 * É o que deixa o React Query segurar o dado quando a rede cai com uma busca no ar: entre uma tentativa e
 * outra ele confere o `onlineManager` e, sem rede, PAUSA a busca até a conexão voltar, mantendo a query em
 * sucesso com o dado que já tinha. Com `retry: false` a mesma queda vira erro na hora: a tela mostra
 * "Rota não encontrada" com a rota no cache, e o persister (que só grava query em sucesso) tira a rota do
 * aparelho. Timeout fica de fora para não multiplicar a espera de 60 s; resposta do servidor (4xx/5xx)
 * continua falhando como antes.
 */
// `DefaultError` (e não `unknown`): o tipo do parâmetro entra na inferência do erro do `useQuery`.
export function tentarDeNovoSeCaiuARede(failureCount: number, error: DefaultError): boolean {
  return erroDeRede(error) && !erroDeTimeout(error) && failureCount < MAX_TENTATIVAS
}
