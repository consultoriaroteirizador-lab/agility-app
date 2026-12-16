import { useCallback, useEffect, useState } from 'react'
import { AppState } from 'react-native'

import * as Network from 'expo-network'

import { useAuthCredentialsService } from '@/services/authCredentials/useAuthCredentialsService'

import { drainOutbox } from './drainOutbox'
import { getOutboxStore } from './getOutboxStore'
import { subscribeOutbox, subscribeOutboxDrainRequests } from './outboxEvents'
import { outboxOwner } from './outboxOwner'
import type { OutboxItem, OutboxKind } from './outboxTypes'

/** Dono da fila da sessão atual; null sem tenant ou usuário. */
export function useOutboxOwner(): string | null {
  const { authCredentials, userAuth } = useAuthCredentialsService()
  return outboxOwner(authCredentials?.tenantId, userAuth?.id)
}

/**
 * Drena a fila no login/boot, quando a conexão volta, quando o app volta ao primeiro plano e a cada
 * `requestOutboxDrain` (depois de enfileirar: no timeout a rede não muda de estado e nada mais dispararia).
 */
export function useOutboxSync(): void {
  const owner = useOutboxOwner()

  useEffect(() => {
    if (!owner) return
    let current = true
    const drain = () => {
      drainOutbox(owner, undefined, { isCurrent: () => current }).catch(() => undefined)
    }
    drain()

    const unsubscribeRequests = subscribeOutboxDrainRequests(drain)

    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') drain()
    })

    // No web o expo-network escuta online/offline; se a plataforma não suportar, só perdemos este gatilho.
    let network: { remove: () => void } | undefined
    try {
      network = Network.addNetworkStateListener(state => {
        if (state.isConnected) drain()
      })
    } catch {
      network = undefined
    }

    return () => {
      current = false
      unsubscribeRequests()
      appState.remove()
      network?.remove()
    }
  }, [owner])
}

/** Itens do dono atual (PENDING e FAILED) de um tipo (ou de todos, sem `kind`), atualizados a cada mudança na fila. */
export function useOutboxItems(kind?: OutboxKind): OutboxItem[] {
  const owner = useOutboxOwner()
  const [items, setItems] = useState<OutboxItem[]>([])

  const reload = useCallback(async () => {
    if (!owner) return []
    return (await getOutboxStore().list(owner)).filter(i => kind === undefined || i.kind === kind)
  }, [owner, kind])

  useEffect(() => {
    let active = true
    const refresh = () => {
      reload()
        .then(next => {
          if (active) setItems(next)
        })
        .catch(() => undefined)
    }
    refresh()
    const unsubscribe = subscribeOutbox(refresh)
    return () => {
      active = false
      unsubscribe()
    }
  }, [reload])

  return items
}
