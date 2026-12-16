import type { Persister } from '@tanstack/react-query-persist-client'

export { PERSIST_MAX_AGE_MS, persistBuster, ROUTE_OFFLINE_KEY_PREFIXES, shouldPersistQuery } from './routePersistPolicy'

export const QUERY_CACHE_STORAGE_KEY = 'agility-query-cache'
export const QUERY_CACHE_OWNER_KEY = 'agility-query-cache-owner'

/** Web: sem persistência (o bundle web não pode puxar o expo-sqlite/wasm), como a fila da Parte 1. */
export function createRoutePersister(): Persister | null {
  return null
}

export async function clearPersistedQueryCache(): Promise<void> {
  // nada a apagar
}

export async function clearPersistedQueryCacheIfOwnerChanged(_owner: string): Promise<void> {
  // nada a apagar
}
