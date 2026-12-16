import { storage } from '@/services/storage/storage'

/**
 * Avisos que a sincronização deixa para o motorista, por dono (tenant:motorista):
 * - CONFLICT: a central mudou a parada enquanto ele estava sem rede; ela vai revisar.
 * - CODE_MISMATCH: o código digitado sem rede não confere; a ação valeu e a central foi avisada.
 * - RESOLVED: a central já decidiu o conflito (`resolution`).
 * Esta camada só guarda; quem mostra decide o texto.
 */
export type SyncNoticeKind = 'CONFLICT' | 'CODE_MISMATCH' | 'RESOLVED'

export interface SyncNotice {
  /** `<id da ação>:<kind>`: o reenvio da mesma ação não duplica o aviso. */
  id: string
  kind: SyncNoticeKind
  /** null quando a ação é da rota (início, conclusão, formulário da rota). */
  serviceId: string | null
  routingId: string
  /** Código da parada como o card mostra (`identificationCode`), se estava no cache. */
  stopCode?: string
  /** Frase pronta da central (aviso `service_updated`), quando houver; vale sobre o texto padrão. */
  message?: string
  resolution?: 'KEEP_DRIVER' | 'KEEP_OPERATOR' | 'ACKNOWLEDGED'
  /** ms desde a época, quando o aviso foi gravado. */
  createdAt: number
}

const KEY_PREFIX = 'sync-notices'
/** Avisos são lidos e dispensados; acima disso, os mais antigos saem. */
const MAX_NOTICES = 50

function noticesKey(owner: string): string {
  return `${KEY_PREFIX}:${owner}`
}

const listeners = new Set<() => void>()

/** Avisa a cada aviso gravado ou dispensado (a tela relê com `listSyncNotices`). */
export function subscribeSyncNotices(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function notify(): void {
  listeners.forEach(listener => listener())
}

export async function listSyncNotices(owner: string): Promise<SyncNotice[]> {
  try {
    const saved = await storage.getItem<SyncNotice[]>(noticesKey(owner))
    return Array.isArray(saved) ? saved : []
  } catch {
    return []
  }
}

/** Best-effort: nunca lança. Quem chama é o envio da fila, e o servidor já aplicou a ação. */
export async function addSyncNotice(owner: string, notice: SyncNotice): Promise<void> {
  try {
    const current = await storage.getItem<SyncNotice[]>(noticesKey(owner))
    const list = Array.isArray(current) ? current : []
    if (list.some(n => n.id === notice.id)) return
    await storage.setItem(noticesKey(owner), [...list, notice].slice(-MAX_NOTICES))
    notify()
  } catch {
    // best-effort
  }
}

export async function dismissSyncNotice(owner: string, id: string): Promise<void> {
  try {
    const list = await listSyncNotices(owner)
    const next = list.filter(n => n.id !== id)
    if (next.length === list.length) return
    await storage.setItem(noticesKey(owner), next)
    notify()
  } catch {
    // best-effort
  }
}
