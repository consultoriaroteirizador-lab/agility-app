import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import type { Persister } from '@tanstack/react-query-persist-client'
import storage from 'expo-sqlite/kv-store'

export { PERSIST_MAX_AGE_MS, persistBuster, ROUTE_OFFLINE_KEY_PREFIXES, shouldPersistQuery } from './routePersistPolicy'

export const QUERY_CACHE_STORAGE_KEY = 'agility-query-cache'
/** O dono (tenant:usuário) do cache gravado: o próximo que entrar sabe se o cache é dele. */
export const QUERY_CACHE_OWNER_KEY = 'agility-query-cache-owner'

/** Nativo: o cache vive no kv-store do expo-sqlite. A web usa queryPersister.web.ts (sem persistência). */
export function createRoutePersister(): Persister | null {
  return createAsyncStoragePersister({ storage, key: QUERY_CACHE_STORAGE_KEY })
}

/** Apaga o cache gravado e o dono dele (logout): junto com `queryClient.clear()`, para a rota do anterior não voltar. */
export async function clearPersistedQueryCache(): Promise<void> {
  try {
    await storage.removeItem(QUERY_CACHE_STORAGE_KEY)
    await storage.removeItem(QUERY_CACHE_OWNER_KEY)
  } catch {
    // best-effort
  }
}

/**
 * Entrou uma sessão (login ou o boot com a sessão salva): apaga o cache gravado só se ele é de outro dono, e passa
 * a lembrar este. O mesmo dono reabrindo o app mantém a rota gravada, que é o que ele precisa sem rede.
 */
export async function clearPersistedQueryCacheIfOwnerChanged(owner: string): Promise<void> {
  try {
    const last = await storage.getItem(QUERY_CACHE_OWNER_KEY)
    if (last === owner) return
    if (last !== null) await storage.removeItem(QUERY_CACHE_STORAGE_KEY)
    await storage.setItem(QUERY_CACHE_OWNER_KEY, owner)
  } catch {
    // best-effort: o buster do persister já separa os donos
  }
}
