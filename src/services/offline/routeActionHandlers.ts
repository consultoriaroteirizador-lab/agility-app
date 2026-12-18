import type { QueryClient } from '@tanstack/react-query'
import * as FileSystem from 'expo-file-system/legacy'

import { apiAgility } from '@/api/apiConfig'
import { mensagemDaApi } from '@/api/apiErrorMessage'
import type { BaseResponse } from '@/api/baseResponse'
import { uploadServicePhotoUris, uploadSignature } from '@/domain/agility/service/serviceUploadUtils'
import { KEY_ROUTINGS, KEY_SERVICES, moneyChangedKeys, routeStopChangedKeys } from '@/domain/queryKeys'
import { onDrainSettled, OutboxRefusal, registerOutboxHandler, tentarDeNovo } from '@/services/outbox/drainOutbox'
import type { OutboxItem } from '@/services/outbox/outboxTypes'

import { ROUTE_ACTION_KINDS, settleRouteAction, type RouteActionKind } from './localProjection'
import type { RouteActionFileField, RouteActionOutboxPayload } from './routeActions'
import { addSyncNotice, type SyncNotice } from './syncNoticesStorage'

/** O `SyncResult` de `POST /driver-sync/actions` (agility-services, driver-sync-action.dto.ts). */
export interface DriverSyncResult {
  actionId: string
  outcome: 'APPLIED' | 'MERGED' | 'FACT_PREVAILED' | 'SAME_RESULT' | 'CONFLICT_PENDING' | 'SKIPPED' | 'REJECTED' | 'IN_FLIGHT'
  message?: string
  codeMismatch?: boolean
  resolution?: 'KEEP_DRIVER' | 'KEEP_OPERATOR' | 'ACKNOWLEDGED'
}

const SEM_ENVIO = 'Não foi possível enviar.'

/**
 * Erros no formato do interceptor da API (`{ response: { status }, error: { message } }`), para o dreno decidir
 * como decide com uma resposta HTTP: 503 é "tente depois" (fica PENDING), 422 é recusa (FAILED com a mensagem).
 */
function apiShapedError(status: number, message: string, code: string) {
  return { success: false, response: { status }, error: { message, code } }
}

/** Kinds cuja `photoProof` é lista (o `ApplyOccurrenceDto`); nos demais é texto com vírgula. */
const PHOTO_PROOF_AS_LIST: readonly RouteActionKind[] = ['SERVICE_OCCURRENCE']

function existingKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string' && v !== '')
  if (typeof value === 'string' && value !== '') return value.split(',')
  return []
}

export const FOTO_SUMIU = 'A foto não está mais no aparelho.'
export const FOTO_RECUSADA = 'Não foi possível enviar a foto.'

/**
 * Arquivo sumido (limpeza do sistema, app reinstalado) faria o upload falhar sem resposta HTTP, igual a falta de
 * rede: o item ficaria PENDING para sempre e travaria as ações seguintes da rota. Confere antes e recusa de vez.
 */
async function assertLocalFilesExist(saved: RouteActionOutboxPayload): Promise<void> {
  for (const uri of (saved.localFiles ?? []).flatMap(g => g.uris)) {
    let exists = false
    try {
      exists = (await FileSystem.getInfoAsync(uri)).exists
    } catch {
      exists = false
    }
    if (!exists) throw new OutboxRefusal(FOTO_SUMIU)
  }
}

/** Sem rede ou 5xx: relança (fica na fila). Recusa do upload: frase do motorista, não o texto cru do endpoint. */
async function upload<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send()
  } catch (e) {
    if (tentarDeNovo(e)) throw e
    throw new OutboxRefusal(FOTO_RECUSADA)
  }
}

/** Troca as fotos locais pelas chaves do upload, no campo e no formato que o envio online usa. */
async function withUploadedFiles(kind: RouteActionKind, saved: RouteActionOutboxPayload): Promise<Record<string, unknown>> {
  await assertLocalFilesExist(saved)
  const payload: Record<string, unknown> = { ...saved.payload }
  for (const group of saved.localFiles ?? []) {
    const [parent, leaf] = splitField(group.field)
    const holder = parent ? { ...((payload[parent] as Record<string, unknown> | undefined) ?? {}) } : payload
    if (leaf === 'customerSignature') {
      const key = await upload(() => uploadSignature(group.uris[0], saved.serviceId))
      if (key) holder[leaf] = key
    } else {
      const uploaded = await upload(() => uploadServicePhotoUris(group.uris, saved.serviceId))
      const keys = [...existingKeys(holder[leaf]), ...uploaded]
      if (keys.length > 0) holder[leaf] = !parent && PHOTO_PROOF_AS_LIST.includes(kind) ? keys : keys.join(',')
    }
    if (parent) payload[parent] = holder
  }
  return payload
}

function splitField(field: RouteActionFileField): [string | null, 'photoProof' | 'customerSignature'] {
  const dot = field.indexOf('.')
  if (dot < 0) return [null, field as 'photoProof' | 'customerSignature']
  return [field.slice(0, dot), field.slice(dot + 1) as 'photoProof' | 'customerSignature']
}

async function postAction(item: OutboxItem, saved: RouteActionOutboxPayload, payload: Record<string, unknown>): Promise<DriverSyncResult> {
  const body = {
    id: item.id,
    kind: item.kind,
    occurredAt: saved.occurredAt,
    routingId: saved.routingId,
    ...(saved.serviceId ? { serviceId: saved.serviceId } : {}),
    ...(saved.baseUpdatedAt ? { baseUpdatedAt: saved.baseUpdatedAt } : {}),
    payload,
  }
  const { data } = await apiAgility.post<BaseResponse<DriverSyncResult>>('/driver-sync/actions', body)
  const result = data?.result
  // 200 sem resultado não diz se aplicou: um erro fora da API vira FAILED com a frase genérica.
  if (!result || typeof result.outcome !== 'string') throw new Error('Resposta do sync sem resultado.')
  return result
}

/** As mesmas chaves que a tela invalida depois de mexer na parada; conclusões também mexem no dinheiro. */
function keysAfter(kind: RouteActionKind, saved: RouteActionOutboxPayload): readonly unknown[][] {
  const keys = routeStopChangedKeys(saved.routingId, saved.serviceId)
  if (kind === 'ROUTING_START' || kind === 'ROUTING_COMPLETE') keys.push([KEY_ROUTINGS, 'my-routings'])
  if (kind === 'SERVICE_COMPLETION' || kind === 'SERVICE_OCCURRENCE' || kind === 'ROUTING_COMPLETE') keys.push(...moneyChangedKeys())
  return keys
}

/**
 * O que a drenagem em curso já resolveu: as projeções a tirar e as chaves a reler. Sai tudo de uma vez quando a
 * drenagem termina (`onDrainSettled`). Reler a cada item fazia 11 ações virarem ~620 GETs, que disputavam o servidor
 * com o próprio envio da fila (medido no aparelho em 18/12/2026). Até lá a tela segue com a projeção local.
 */
interface SettleBatch {
  itemIds: string[]
  keys: Map<string, unknown[]>
}

function flushSettled(qc: QueryClient, batch: SettleBatch): void {
  const itemIds = batch.itemIds.splice(0)
  const keys = [...batch.keys.values()]
  batch.keys.clear()
  for (const id of itemIds) settleRouteAction(qc, id)
  for (const queryKey of keys) void qc.invalidateQueries({ queryKey })
}

function stopCodeOf(qc: QueryClient, serviceId: string | undefined): string | undefined {
  if (!serviceId) return undefined
  const data = qc.getQueryData<{ result?: { identificationCode?: string | null } }>([KEY_SERVICES, serviceId])
  return data?.result?.identificationCode ?? undefined
}

/** CONFLICT_PENDING e código divergente viram aviso; depois que a central decide, o reenvio traz a decisão. */
async function recordNotices(qc: QueryClient, item: OutboxItem, saved: RouteActionOutboxPayload, result: DriverSyncResult): Promise<void> {
  const stopCode = stopCodeOf(qc, saved.serviceId)
  const base = {
    serviceId: saved.serviceId ?? null,
    routingId: saved.routingId,
    createdAt: Date.now(),
    ...(stopCode ? { stopCode } : {}),
  }
  const notices: SyncNotice[] = []
  if (result.resolution) {
    notices.push({ ...base, id: `${item.id}:RESOLVED`, kind: 'RESOLVED', resolution: result.resolution })
  } else {
    if (result.outcome === 'CONFLICT_PENDING') notices.push({ ...base, id: `${item.id}:CONFLICT`, kind: 'CONFLICT' })
    if (result.codeMismatch) notices.push({ ...base, id: `${item.id}:CODE_MISMATCH`, kind: 'CODE_MISMATCH' })
  }
  for (const notice of notices) await addSyncNotice(item.owner, notice)
}

/**
 * Envia uma ação da rota: sobe as fotos locais, troca as URIs pelas chaves e manda tudo ao endpoint único do sync.
 * Qualquer resultado que não seja recusa nem "ainda aplicando" é sucesso: o servidor guardou a ação (aplicada,
 * juntada, superada por um fato, já igual, em conflito para a central, ou sem efeito). Em sucesso e em recusa, a
 * projeção sai e as chaves da rota são relidas; o que vale passa a ser o servidor.
 */
async function sendRouteAction(qc: QueryClient, batch: SettleBatch, item: OutboxItem): Promise<void> {
  const kind = item.kind as RouteActionKind
  const saved = item.payload as RouteActionOutboxPayload
  const settle = () => {
    batch.itemIds.push(item.id)
    for (const key of keysAfter(kind, saved)) batch.keys.set(JSON.stringify(key), key)
  }

  let result: DriverSyncResult
  try {
    result = await postAction(item, saved, await withUploadedFiles(kind, saved))
  } catch (e) {
    // Sem rede, 5xx, 401/408/429: o item fica na fila e a projeção continua. Qualquer outro erro é recusa de vez.
    if (!tentarDeNovo(e)) settle()
    throw e
  }

  if (result.outcome === 'IN_FLIGHT') {
    throw apiShapedError(503, 'O envio anterior desta ação ainda está em andamento.', 'SYNC_IN_FLIGHT')
  }
  settle()
  if (result.outcome === 'REJECTED') {
    throw apiShapedError(422, result.message || SEM_ENVIO, 'SYNC_REJECTED')
  }
  await recordNotices(qc, item, saved, result)
}

/** Registra o envio dos 8 tipos de ação da rota na fila. Chamar antes da primeira drenagem. */
let stopFlushing: (() => void) | undefined

export function registerRouteActionHandlers(qc: QueryClient): void {
  const batch: SettleBatch = { itemIds: [], keys: new Map() }
  stopFlushing?.()
  stopFlushing = onDrainSettled(() => flushSettled(qc, batch))
  for (const kind of ROUTE_ACTION_KINDS) {
    registerOutboxHandler(kind, item => sendRouteAction(qc, batch, item), {
      // A recusa do sync vem em pt-BR do back ("Parada não pertence à sua rota."): o histórico mostra ela.
      failureMessage: error => mensagemDaApi(error, SEM_ENVIO),
    })
  }
}
