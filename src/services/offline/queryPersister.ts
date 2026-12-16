import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import type { Persister } from '@tanstack/react-query-persist-client'
import storage from 'expo-sqlite/kv-store'

export { PERSIST_MAX_AGE_MS, persistBuster, ROUTE_OFFLINE_KEY_PREFIXES, shouldPersistQuery } from './routePersistPolicy'

export const QUERY_CACHE_STORAGE_KEY = 'agility-query-cache'

/** Nativo: o cache vive no kv-store do expo-sqlite. A web usa queryPersister.web.ts (sem persistência). */
export function createRoutePersister(): Persister | null {
  return createAsyncStoragePersister({ storage, key: QUERY_CACHE_STORAGE_KEY })
}

/** Apaga o cache gravado (login/logout): junto com `queryClient.clear()`, para a rota do anterior não voltar. */
export async function clearPersistedQueryCache(): Promise<void> {
  try {
    await storage.removeItem(QUERY_CACHE_STORAGE_KEY)
  } catch {
    // best-effort
  }
}
