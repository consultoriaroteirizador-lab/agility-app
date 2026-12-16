/** Abastecimento (Parte 1) e as ações da rota feitas sem rede (Parte 2: `RouteActionKind` em services/offline). */
export type OutboxKind =
  | 'FUEL_ENTRY'
  | 'ROUTING_START'
  | 'SERVICE_START'
  | 'SERVICE_ATTENDANCE'
  | 'LINE_CHECK'
  | 'FORM_ANSWER'
  | 'SERVICE_COMPLETION'
  | 'SERVICE_OCCURRENCE'
  | 'ROUTING_COMPLETE'
export type OutboxStatus = 'PENDING' | 'FAILED'

export interface OutboxItem {
  id: string
  kind: OutboxKind
  owner: string
  payload: unknown
  files: string[]
  status: OutboxStatus
  attempts: number
  lastError: string | null
  createdAt: number
}

export type OutboxNewItem = Pick<OutboxItem, 'id' | 'kind' | 'owner' | 'payload' | 'files'>

export interface OutboxStore {
  /** id repetido = no-op */
  enqueue(item: OutboxNewItem): Promise<void>
  /** createdAt ASC, PENDING e FAILED */
  list(owner: string): Promise<OutboxItem[]>
  /** apaga a linha */
  markSent(id: string): Promise<void>
  markFailed(id: string, message: string): Promise<void>
  bumpAttempt(id: string, message: string): Promise<void>
  discard(id: string): Promise<void>
}
