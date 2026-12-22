import { CORRUPTED_ROW_MESSAGE, toOutboxItem, type OutboxRow } from '../outboxRow'
import { migrateOutboxTable } from '../sqliteOutboxStore'

const row = (over: Partial<OutboxRow> = {}): OutboxRow => ({
  id: 'k1',
  kind: 'FUEL_ENTRY',
  owner: 't:u',
  payload: JSON.stringify({ a: 1 }),
  files: JSON.stringify(['file:///0.jpg', 'file:///1.jpg']),
  status: 'PENDING',
  attempts: 2,
  last_error: 'Sem conexão.',
  created_at: 10,
  ...over,
})

describe('toOutboxItem', () => {
  it('linha boa vira o item, com payload e fotos lidos', () => {
    expect(toOutboxItem(row())).toEqual({
      id: 'k1',
      kind: 'FUEL_ENTRY',
      owner: 't:u',
      payload: { a: 1 },
      files: ['file:///0.jpg', 'file:///1.jpg'],
      status: 'PENDING',
      attempts: 2,
      lastError: 'Sem conexão.',
      createdAt: 10,
      firstFailedAt: null,
    })
  })

  it.each([
    ['payload que não é JSON', { payload: '{quebrado' }],
    ['fotos que não são JSON', { files: '[quebrado' }],
    ['fotos que não são lista de textos', { files: JSON.stringify({ 0: 'a' }) }],
    ['fotos com item que não é texto', { files: JSON.stringify(['a', 1]) }],
  ])('%s: não lança; volta FAILED com o aviso, para aparecer no histórico e ser descartada', (_n, over) => {
    expect(CORRUPTED_ROW_MESSAGE).toBe('Dados do envio corrompidos.')
    expect(toOutboxItem(row(over))).toEqual({
      id: 'k1',
      kind: 'FUEL_ENTRY',
      owner: 't:u',
      payload: null,
      files: [],
      status: 'FAILED',
      attempts: 2,
      lastError: 'Dados do envio corrompidos.',
      createdAt: 10,
      firstFailedAt: null,
    })
  })

  it('uma linha corrompida não derruba as outras', () => {
    const items = [row({ id: 'a' }), row({ id: 'b', payload: 'x' }), row({ id: 'c' })].map(toOutboxItem)
    expect(items.map(i => [i.id, i.status])).toEqual([
      ['a', 'PENDING'],
      ['b', 'FAILED'],
      ['c', 'PENDING'],
    ])
  })

  it('first_failed_at vira firstFailedAt; linha sem a coluna (antes da migração) vira null', () => {
    expect(toOutboxItem(row({ first_failed_at: 1234 })).firstFailedAt).toBe(1234)
    expect(toOutboxItem(row({ first_failed_at: null })).firstFailedAt).toBeNull()
    expect(toOutboxItem(row()).firstFailedAt).toBeNull()
  })
})

describe('migrateOutboxTable', () => {
  function fakeDb(columns: string[]) {
    return {
      getAllAsync: jest.fn(async () => columns.map(name => ({ name }))),
      execAsync: jest.fn(async () => undefined),
    }
  }

  it('tabela antiga (aparelho que já tinha a fila): acrescenta first_failed_at', async () => {
    const db = fakeDb(['id', 'kind', 'status', 'attempts', 'last_error', 'created_at'])
    await migrateOutboxTable(db as never)
    expect(db.execAsync).toHaveBeenCalledWith('ALTER TABLE outbox ADD COLUMN first_failed_at INTEGER')
  })

  it('coluna já existe: não altera (roda a cada abertura sem erro)', async () => {
    const db = fakeDb(['id', 'created_at', 'first_failed_at'])
    await migrateOutboxTable(db as never)
    expect(db.execAsync).not.toHaveBeenCalled()
  })
})
