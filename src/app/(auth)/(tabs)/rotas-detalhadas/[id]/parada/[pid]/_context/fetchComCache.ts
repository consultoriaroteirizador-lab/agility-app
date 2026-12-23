import type { QueryClient } from '@tanstack/react-query';

import { erroDeRede, erroTransitorio } from '@/api/apiErrorMessage';

/**
 * Busca pelo cache do React Query sem nunca travar: `networkMode: 'always'` faz o `fetchQuery` tentar a
 * request mesmo com o `onlineManager` offline (por padrão ele pausaria e a promessa nunca resolveria).
 * `staleTime: 0`: online sempre busca (o cache de 5 min do client serviria linhas já conferidas como
 * pendentes). Se a request falha por rede, o próprio `queryFn` devolve o que já está no cache: a query fica
 * em sucesso. Falhar fora dele deixaria a query em erro, e o persister (que só grava sucesso) tiraria as
 * linhas e os formulários do aparelho na primeira parada aberta sem rede. Sem cache, repassa o erro.
 */
export async function fetchComCache<T>(client: QueryClient, queryKey: readonly unknown[], queryFn: () => Promise<T>): Promise<T> {
  const buscarOuUsarCache = async (): Promise<T> => {
    try {
      return await queryFn();
    } catch (error) {
      if (erroDeRede(error) || erroTransitorio(error)) {
        const emCache = client.getQueryData<T>(queryKey);
        if (emCache !== undefined) return emCache;
      }
      throw error;
    }
  };
  return client.fetchQuery({ queryKey, queryFn: buscarOuUsarCache, networkMode: 'always', retry: false, staleTime: 0 });
}
