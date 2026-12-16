import { useEffect, useRef } from 'react'

import { clearPersistedQueryCache, clearPersistedQueryCacheIfOwnerChanged } from './queryPersister'

/**
 * Quando apagar o cache da rota gravado no aparelho. Só no logout explícito (havia sessão e não há mais) ou quando
 * entra um dono diferente do último. Abrir o app com a sessão salva também passa de "sem credenciais" para "com
 * credenciais", mas não é login: apagar ali levava, antes da restauração, a rota que o motorista precisa sem rede.
 */
export function usePersistedCacheLifecycle(hasSession: boolean, owner: string | null): void {
  const hadSession = useRef(false)

  useEffect(() => {
    if (hadSession.current && !hasSession) void clearPersistedQueryCache()
    hadSession.current = hasSession
  }, [hasSession])

  useEffect(() => {
    if (owner) void clearPersistedQueryCacheIfOwnerChanged(owner)
  }, [owner])
}
