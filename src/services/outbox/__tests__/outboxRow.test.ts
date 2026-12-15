import { CORRUPTED_ROW_MESSAGE, toOutboxItem, type OutboxRow } from '../outboxRow'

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
})
