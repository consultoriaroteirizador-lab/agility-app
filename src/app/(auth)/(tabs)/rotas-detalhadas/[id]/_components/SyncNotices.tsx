/**
 * Avisos do que aconteceu com o que o motorista fez sem internet: a central vai revisar (conflito), o código
 * digitado não confere, a central já decidiu, a ação foi recusada ("Não enviado") ou o servidor a recusa há mais de
 * 2 h e ela continua tentando. Só aparece com algo a dizer.
 */
import { useRef } from 'react'

import { Box, Text, TouchableOpacityBox } from '@/components'
import type { SyncNotice } from '@/services/offline/syncNoticesStorage'
import { useSyncNotices } from '@/services/offline/useSyncNotices'
import { discardOutboxItem } from '@/services/outbox/discardOutboxItem'
import type { OutboxItem, OutboxKind } from '@/services/outbox/outboxTypes'
import { useOutboxItems } from '@/services/outbox/useOutboxSync'
import { useToastService } from '@/services/Toast/useToast'

export function textoDoAviso(notice: SyncNotice): string {
  if (notice.message) return notice.message
  const parada = notice.stopCode ? `a parada ${notice.stopCode}` : 'a parada'
  if (notice.kind === 'CODE_MISMATCH') {
    return `O código informado ${notice.stopCode ? `na parada ${notice.stopCode}` : 'na parada'} não confere. A central foi avisada.`
  }
  if (notice.kind === 'RESOLVED') return `A central revisou ${parada}.`
  return `A central vai revisar ${parada}.`
}

function routingIdOf(payload: unknown): string | undefined {
  const id = (payload as { routingId?: unknown } | null)?.routingId
  return typeof id === 'string' ? id : undefined
}

function serviceIdOf(payload: unknown): string | undefined {
  const id = (payload as { serviceId?: unknown } | null)?.serviceId
  return typeof id === 'string' ? id : undefined
}

/** Há quanto tempo a ação leva erro do servidor antes de o motorista ser avisado. */
export const PRESA_HA_MS = 2 * 60 * 60 * 1000

const NOME_DA_ACAO: Record<OutboxKind, string> = {
  ROUTING_START: 'Início da rota',
  SERVICE_START: 'A caminho',
  SERVICE_ATTENDANCE: 'Início do atendimento',
  LINE_CHECK: 'Conferência dos itens',
  FORM_ANSWER: 'Formulário',
  SERVICE_COMPLETION: 'Conclusão',
  SERVICE_OCCURRENCE: 'Ocorrência',
  ROUTING_COMPLETE: 'Encerramento da rota',
  FUEL_ENTRY: 'Abastecimento',
}

/** "Conclusão da parada P-9: Não conseguimos registrar esta ação. Fale com a central." */
export function textoDaAcaoPresa(item: OutboxItem, stopCode?: string): string {
  const acao = `${NOME_DA_ACAO[item.kind] ?? 'Ação'}${stopCode ? ` da parada ${stopCode}` : ''}`
  return `${acao}: Não conseguimos registrar esta ação. Fale com a central.`
}

/**
 * A ação segue PENDING (a fila não desiste: num deploy todo envio leva 5xx), mas o servidor a recusa há mais de
 * 2 h. O motorista não tem o que fazer no app; quem destrava é a central, então o aviso não tem "Descartar".
 */
function presaHaTempoDemais(item: OutboxItem, agora: number): boolean {
  return item.status === 'PENDING' && typeof item.firstFailedAt === 'number' && agora - item.firstFailedAt > PRESA_HA_MS
}

export interface SyncNoticesProps {
  routingId: string
  /** Código da parada (identificationCode) por serviceId, para dizer em qual parada está a ação presa. */
  stopCodes?: Record<string, string>
}

export function SyncNotices({ routingId, stopCodes }: SyncNoticesProps) {
  const { notices, dismiss } = useSyncNotices(routingId)
  const { showToast } = useToastService()
  const descartando = useRef(false)
  const daRota = useOutboxItems().filter(item => routingIdOf(item.payload) === routingId)
  const failed = daRota.filter(item => item.status === 'FAILED')
  // Relido a cada mudança na fila: cada nova tentativa (até 60 s) grava a falha e redesenha.
  const agora = Date.now()
  const presas = daRota.filter(item => presaHaTempoDemais(item, agora))

  if (notices.length === 0 && failed.length === 0 && presas.length === 0) return null

  // Tira da fila (e as fotos). A projeção local já saiu quando o envio foi recusado (`settleRouteAction`).
  async function descartar(id: string) {
    if (descartando.current) return
    descartando.current = true
    try {
      await discardOutboxItem(id)
    } catch {
      showToast({ message: 'Não foi possível descartar. Tente de novo.', type: 'error' })
    } finally {
      descartando.current = false
    }
  }

  return (
    <Box gap="y8" marginBottom="y12">
      {notices.map(notice => (
        <Box
          key={notice.id}
          backgroundColor="yellow40"
          borderRadius="s8"
          paddingHorizontal="x12"
          paddingVertical="y8"
          flexDirection="row"
          alignItems="center"
          gap="x8"
        >
          <Text preset="text13" color="gray800" flex={1}>
            {textoDoAviso(notice)}
          </Text>
          <TouchableOpacityBox
            testID={`dispensar-${notice.id}`}
            accessibilityRole="button"
            accessibilityLabel="Dispensar aviso"
            onPress={() => dismiss(notice.id)}
            padding="x8"
          >
            <Text preset="text13" fontWeightPreset="semibold" color="gray800">
              OK
            </Text>
          </TouchableOpacityBox>
        </Box>
      ))}
      {presas.map(item => {
        const serviceId = serviceIdOf(item.payload)
        return (
          <Box key={item.id} testID={`presa-${item.id}`}>
            <Text preset="text13" color="colorTextWarning">
              {textoDaAcaoPresa(item, serviceId ? stopCodes?.[serviceId] : undefined)}
            </Text>
          </Box>
        )
      })}
      {failed.map(item => (
        <Box key={item.id} flexDirection="row" alignItems="center" gap="x8">
          <Text preset="text13" color="colorTextWarning" flex={1}>
            {`Não enviado: ${item.lastError ?? 'erro desconhecido'}`}
          </Text>
          <TouchableOpacityBox testID={`descartar-${item.id}`} accessibilityRole="button" padding="x8" onPress={() => descartar(item.id)}>
            <Text preset="text13" color="redError" fontWeightPreset="semibold">
              Descartar
            </Text>
          </TouchableOpacityBox>
        </Box>
      ))}
    </Box>
  )
}
