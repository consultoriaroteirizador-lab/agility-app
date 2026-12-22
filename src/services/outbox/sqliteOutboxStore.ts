import type { SQLiteDatabase } from 'expo-sqlite'

import { notifyOutboxChanged } from './outboxEvents'
import { toOutboxItem, type OutboxRow } from './outboxRow'
import type { OutboxStore } from './outboxTypes'

const DDL = `
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS outbox (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    owner TEXT NOT NULL,
    payload TEXT NOT NULL,
    files TEXT NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at INTEGER NOT NULL,
    first_failed_at INTEGER
  );
`

/**
 * Aparelhos já têm a tabela sem `first_failed_at` (o CREATE acima não altera tabela existente). Confere a coluna
 * antes do ALTER para rodar a cada abertura sem erro. Exportada para o teste.
 */
export async function migrateOutboxTable(db: Pick<SQLiteDatabase, 'getAllAsync' | 'execAsync'>): Promise<void> {
  const columns = await db.getAllAsync<{ name: string }>('PRAGMA table_info(outbox)')
  if (!columns.some(c => c.name === 'first_failed_at')) {
    await db.execAsync('ALTER TABLE outbox ADD COLUMN first_failed_at INTEGER')
  }
}

let dbPromise: Promise<SQLiteDatabase> | null = null

function getDb(): Promise<SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      // require tardio: o módulo nativo não deve ser carregado na web/testes
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const SQLite = require('expo-sqlite') as typeof import('expo-sqlite')
      const db = await SQLite.openDatabaseAsync('agility-outbox.db')
      await db.execAsync(DDL)
      await migrateOutboxTable(db)
      return db
    })().catch(error => {
      dbPromise = null
      throw error
    })
  }
  return dbPromise
}

export function createSqliteOutboxStore(): OutboxStore {
  return {
    async enqueue(item) {
      const db = await getDb()
      const result = await db.runAsync(
        `INSERT OR IGNORE INTO outbox (id, kind, owner, payload, files, status, attempts, last_error, created_at)
         VALUES (?, ?, ?, ?, ?, 'PENDING', 0, NULL, ?)`,
        [item.id, item.kind, item.owner, JSON.stringify(item.payload ?? null), JSON.stringify(item.files), Date.now()],
      )
      if (result.changes > 0) notifyOutboxChanged()
    },
    async list(owner) {
      const db = await getDb()
      const rows = await db.getAllAsync<OutboxRow>(
        'SELECT * FROM outbox WHERE owner = ? ORDER BY created_at ASC, rowid ASC',
        [owner],
      )
      // Linha a linha e sem lançar: uma corrompida volta FAILED em vez de travar a fila do dono.
      return rows.map(toOutboxItem)
    },
    async markSent(id) {
      const db = await getDb()
      await db.runAsync('DELETE FROM outbox WHERE id = ?', [id])
      notifyOutboxChanged()
    },
    async markFailed(id, message) {
      const db = await getDb()
      await db.runAsync("UPDATE outbox SET status = 'FAILED', last_error = ? WHERE id = ?", [message, id])
      notifyOutboxChanged()
    },
    async bumpAttempt(id, message, opts) {
      const db = await getDb()
      if (opts?.serverError) {
        await db.runAsync(
          'UPDATE outbox SET attempts = attempts + 1, last_error = ?, first_failed_at = COALESCE(first_failed_at, ?) WHERE id = ?',
          [message, Date.now(), id],
        )
      } else {
        await db.runAsync('UPDATE outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?', [message, id])
      }
      notifyOutboxChanged()
    },
    async discard(id) {
      const db = await getDb()
      await db.runAsync('DELETE FROM outbox WHERE id = ?', [id])
      notifyOutboxChanged()
    },
  }
}
