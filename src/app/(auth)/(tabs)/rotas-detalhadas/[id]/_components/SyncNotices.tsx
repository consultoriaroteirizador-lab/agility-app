/**
 * Avisos do que aconteceu com o que o motorista fez sem internet: a central vai revisar (conflito), o código
 * digitado não confere, a central já decidiu, ou a ação foi recusada ("Não enviado"). Só aparece com algo a dizer.
 */
import { Box, Text, TouchableOpacityBox } from '@/components'
import type { SyncNotice } from '@/services/offline/syncNoticesStorage'
import { useSyncNotices } from '@/services/offline/useSyncNotices'
import { useOutboxItems } from '@/services/outbox/useOutboxSync'

export function textoDoAviso(notice: SyncNotice): string {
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

export function SyncNotices({ routingId }: { routingId: string }) {
  const { notices, dismiss } = useSyncNotices(routingId)
  const failed = useOutboxItems().filter(item => item.status === 'FAILED' && routingIdOf(item.payload) === routingId)

  if (notices.length === 0 && failed.length === 0) return null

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
      {failed.map(item => (
        <Text key={item.id} preset="text13" color="colorTextWarning">
          {`Não enviado: ${item.lastError ?? 'erro desconhecido'}`}
        </Text>
      ))}
    </Box>
  )
}
