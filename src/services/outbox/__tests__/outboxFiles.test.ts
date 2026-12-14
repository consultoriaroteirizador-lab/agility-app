import * as FS from 'expo-file-system/legacy'

import { deleteOutboxFiles, persistOutboxFiles } from '../outboxFiles'

jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///docs/',
  makeDirectoryAsync: jest.fn().mockResolvedValue(undefined),
  copyAsync: jest.fn().mockResolvedValue(undefined),
  deleteAsync: jest.fn().mockResolvedValue(undefined),
}))

describe('outboxFiles', () => {
  beforeEach(() => jest.clearAllMocks())

  it('enqueue copia os arquivos para documentDirectory', async () => {
    const out = await persistOutboxFiles('k1', ['file:///cache/a.jpg', 'file:///cache/b.png'])
    expect(FS.makeDirectoryAsync).toHaveBeenCalledWith('file:///docs/outbox/k1/', { intermediates: true })
    expect(FS.copyAsync).toHaveBeenCalledWith({ from: 'file:///cache/a.jpg', to: 'file:///docs/outbox/k1/0.jpg' })
    expect(FS.copyAsync).toHaveBeenCalledWith({ from: 'file:///cache/b.png', to: 'file:///docs/outbox/k1/1.png' })
    expect(out).toEqual(['file:///docs/outbox/k1/0.jpg', 'file:///docs/outbox/k1/1.png'])
  })

  it('deleteOutboxFiles apaga a pasta do item', async () => {
    await deleteOutboxFiles('k1')
    expect(FS.deleteAsync).toHaveBeenCalledWith('file:///docs/outbox/k1/', { idempotent: true })
  })
})
