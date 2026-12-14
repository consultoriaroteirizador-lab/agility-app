import type { SQLiteDatabase } from 'expo-sqlite'

import { notifyOutboxChanged } from './outboxEvents'
import type { OutboxItem, OutboxKind, OutboxStatus, OutboxStore } from './outboxTypes'

interface OutboxRow {
  id: string
  kind: OutboxKind
  owner: string
  payload: string
  files: string
  status: OutboxStatus
  attempts: number
  last_error: string | null
  created_at: number
}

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
    created_at INTEGER NOT NULL
  );
`

let dbPromise: Promise<SQLiteDatabase> | null = null

function getDb(): Promise<SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      // require tardio: o módulo nativo não deve ser carregado na web/testes
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const SQLite = require('expo-sqlite') as typeof import('expo-sqlite')
      const db = await SQLite.openDatabaseAsync('agility-outbox.db')
      await db.execAsync(DDL)
      return db
    })().catch(error => {
      dbPromise = null
      throw error
    })
  }
  return dbPromise
}

function toItem(row: OutboxRow): OutboxItem {
  return {
    id: row.id,
    kind: row.kind,
    owner: row.owner,
    payload: JSON.parse(row.payload),
    files: JSON.parse(row.files),
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    createdAt: row.created_at,
  }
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
      return rows.map(toItem)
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
    async bumpAttempt(id, message) {
      const db = await getDb()
      await db.runAsync('UPDATE outbox SET attempts = attempts + 1, last_error = ? WHERE id = ?', [message, id])
      notifyOutboxChanged()
    },
    async discard(id) {
      const db = await getDb()
      await db.runAsync('DELETE FROM outbox WHERE id = ?', [id])
      notifyOutboxChanged()
    },
  }
}
