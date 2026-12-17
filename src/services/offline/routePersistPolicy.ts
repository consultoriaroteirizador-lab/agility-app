import type { Query } from '@tanstack/react-query'
import Constants from 'expo-constants'

import {
  KEY_DRIVER,
  KEY_FORM_GROUPS,
  KEY_OCCURRENCE_REASONS,
  KEY_ROUTINGS,
  KEY_SERVICES,
  MY_ACTIVE_ROUTINGS_KEY,
} from '@/domain/queryKeys'

/**
 * Num prefixo, `ANY` é o id da rota ou da parada: a chave tem de ter exatamente aquele tamanho e a posição
 * não pode ser uma das palavras de lista abaixo. Assim `['services', id, 'service-draft']`, `['services', id, 'attempts']`
 * e `['routings', 'broadcasting']` ficam de fora (um rascunho velho do back restaurado seria hidratado na parada).
 */
const ANY = '*'

/**
 * As palavras que ocupam a posição do id em chaves de rota e de parada (`['routings', 'broadcasting']`,
 * `['services', 'routing', rid]`). Uma lista só: a persistência e a projeção local precisam concordar sobre o que é id.
 */
export const NOT_AN_ID: ReadonlySet<string> = new Set([
  'broadcasting',
  'in-progress',
  'pending',
  'count',
  'summary',
  'return-manifest',
  'my-routings',
  'map-data',
  'pending-returns',
  'non-delivered',
  'routing',
])

/**
 * O que a tela da rota lê e precisa sobreviver a fechar o app sem rede. Fora daqui nada é gravado:
 * carteira, chat, notificações etc. são dados que o motorista não ganha nada em ver velhos.
 * Casa por prefixo posicional, como o `queryKey` do React Query.
 */
export const ROUTE_OFFLINE_KEY_PREFIXES: readonly (readonly unknown[])[] = [
  // Só a lista de rotas ativas: o histórico inteiro (centenas de rotas) não serve para rodar a rota sem sinal.
  MY_ACTIVE_ROUTINGS_KEY,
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
  const hasId = prefix.includes(ANY)
  if (hasId ? key.length !== prefix.length : key.length < prefix.length) return false
  return prefix.every((part, i) => part === ANY ? typeof key[i] === 'string' && !NOT_AN_ID.has(key[i] as string) : part === key[i])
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
