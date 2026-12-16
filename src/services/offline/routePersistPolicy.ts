import type { Query } from '@tanstack/react-query'
import Constants from 'expo-constants'

import {
  KEY_DRIVER,
  KEY_FORM_GROUPS,
  KEY_OCCURRENCE_REASONS,
  KEY_ROUTINGS,
  KEY_SERVICES,
} from '@/domain/queryKeys'

/** Num prefixo, `ANY` casa qualquer valor naquela posição (o id da rota ou da parada). */
const ANY = '*'

/**
 * O que a tela da rota lê e precisa sobreviver a fechar o app sem rede. Fora daqui nada é gravado:
 * carteira, chat, notificações etc. são dados que o motorista não ganha nada em ver velhos.
 * Casa por prefixo posicional, como o `queryKey` do React Query.
 */
export const ROUTE_OFFLINE_KEY_PREFIXES: readonly (readonly unknown[])[] = [
  [KEY_ROUTINGS, 'my-routings'],
  [KEY_ROUTINGS, ANY],
  [KEY_ROUTINGS, 'map-data'],
  [KEY_ROUTINGS, 'pending-returns'],
  [KEY_ROUTINGS, 'non-delivered'],
  [KEY_SERVICES, 'routing'],
  [KEY_SERVICES, ANY],
  ['serviceLines'],
  [KEY_FORM_GROUPS],
  [KEY_OCCURRENCE_REASONS],
  [KEY_DRIVER, 'me'],
]

/** Depois disso a rota gravada é velha demais para o motorista confiar nela. */
export const PERSIST_MAX_AGE_MS = 48 * 60 * 60_000

function matchesPrefix(key: readonly unknown[], prefix: readonly unknown[]): boolean {
  if (key.length < prefix.length) return false
  return prefix.every((part, i) => part === ANY ? typeof key[i] === 'string' : part === key[i])
}

export function shouldPersistQuery(query: Query): boolean {
  if (query.state.status !== 'success') return false
  return ROUTE_OFFLINE_KEY_PREFIXES.some(prefix => matchesPrefix(query.queryKey, prefix))
}

/**
 * Muda com a versão do app (formato de dado novo) e com o dono (tenant:motorista): outro motorista
 * no mesmo aparelho nunca enxerga a rota do anterior.
 */
export function persistBuster(owner: string | null): string {
  const appVersion = Constants.expoConfig?.version ?? '0'
  return `${appVersion}:${owner ?? 'anon'}`
}
