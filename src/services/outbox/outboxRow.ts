import type { OutboxItem, OutboxKind, OutboxStatus } from './outboxTypes'

/** Linha da tabela `outbox` do SQLite, como o banco devolve. */
export interface OutboxRow {
  id: string
  kind: OutboxKind
  owner: string
  payload: string
  files: string
  status: OutboxStatus
  attempts: number
  last_error: string | null
  created_at: number
  /** Nula até a primeira falha 5xx; ausente em linha lida antes da migração. */
  first_failed_at?: number | null
}

export const CORRUPTED_ROW_MESSAGE = 'Dados do envio corrompidos.'

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(v => typeof v === 'string')
}

/**
 * Converte uma linha sem nunca lançar. Uma linha com payload ou fotos ilegíveis fazia o `list` inteiro lançar e
 * travava a fila do dono em silêncio; agora ela volta FAILED, aparece no histórico e pode ser descartada.
 */
export function toOutboxItem(row: OutboxRow): OutboxItem {
  const base = {
    id: row.id,
    kind: row.kind,
    owner: row.owner,
    attempts: row.attempts,
    createdAt: row.created_at,
    firstFailedAt: row.first_failed_at ?? null,
  }
  let payload: unknown
  let files: unknown
  try {
    payload = JSON.parse(row.payload)
    files = JSON.parse(row.files)
  } catch {
    files = undefined
  }
  if (!isStringList(files)) {
    return { ...base, payload: null, files: [], status: 'FAILED', lastError: CORRUPTED_ROW_MESSAGE }
  }
  return { ...base, payload, files, status: row.status, lastError: row.last_error }
}
