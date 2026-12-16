import { useCallback, useEffect, useState } from 'react'

import { useOutboxOwner } from '@/services/outbox/useOutboxSync'

import { dismissSyncNotice, listSyncNotices, subscribeSyncNotices, type SyncNotice } from './syncNoticesStorage'

/** Avisos da sincronização do dono atual para uma rota; `dismiss` apaga um aviso já lido. */
export function useSyncNotices(routingId: string | undefined): { notices: SyncNotice[]; dismiss: (id: string) => void } {
  const owner = useOutboxOwner()
  const [notices, setNotices] = useState<SyncNotice[]>([])

  useEffect(() => {
    if (!owner) {
      setNotices([])
      return
    }
    let active = true
    const refresh = () => {
      listSyncNotices(owner)
        .then(list => {
          if (active) setNotices(list)
        })
        .catch(() => undefined)
    }
    refresh()
    const unsubscribe = subscribeSyncNotices(refresh)
    return () => {
      active = false
      unsubscribe()
    }
  }, [owner])

  const dismiss = useCallback(
    (id: string) => {
      if (owner) void dismissSyncNotice(owner, id)
    },
    [owner],
  )

  return { notices: notices.filter(n => n.routingId === routingId), dismiss }
}
