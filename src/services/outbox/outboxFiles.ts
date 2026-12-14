import * as FileSystem from 'expo-file-system/legacy'

function itemDir(itemId: string): string {
  return `${FileSystem.documentDirectory}outbox/${itemId}/`
}

function extensionOf(uri: string): string {
  const name = uri.split('?')[0].split('/').pop() ?? ''
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot) : ''
}

/** Copia os arquivos do cache para um lugar durável; devolve os novos caminhos. */
export async function persistOutboxFiles(itemId: string, uris: string[]): Promise<string[]> {
  const dir = itemDir(itemId)
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true })
  const saved: string[] = []
  for (let i = 0; i < uris.length; i++) {
    const to = `${dir}${i}${extensionOf(uris[i])}`
    await FileSystem.copyAsync({ from: uris[i], to })
    saved.push(to)
  }
  return saved
}

export async function deleteOutboxFiles(itemId: string): Promise<void> {
  await FileSystem.deleteAsync(itemDir(itemId), { idempotent: true })
}
