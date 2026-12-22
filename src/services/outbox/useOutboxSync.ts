import { useCallback, useEffect, useState } from 'react'
import { AppState } from 'react-native'

import { onlineManager } from '@tanstack/react-query'
import * as Network from 'expo-network'

import { useAuthCredentialsService } from '@/services/authCredentials/useAuthCredentialsService'
import { reconferirRede } from '@/services/network/onlineManagerSetup'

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
 * Esperas entre as novas tentativas depois que o envio parou por rede ou deixou uma rota presa por 5xx: 5 s, 10 s,
 * 20 s, 40 s e daí a cada 60 s.
 */
const ESPERAS_MS = [5_000, 10_000, 20_000, 40_000, 60_000]

/** A espera antes da tentativa `n` (0 = a primeira depois da parada). */
export function esperaDaTentativa(n: number): number {
  return ESPERAS_MS[Math.min(Math.max(n, 0), ESPERAS_MS.length - 1)]
}

/**
 * Drena a fila no login/boot, quando a conexão volta, quando o app volta ao primeiro plano e a cada
 * `requestOutboxDrain` (depois de enfileirar: no timeout a rede não muda de estado e nada mais dispararia).
 *
 * Quando a drenagem para por rede com o aparelho dizendo que tem rede (sinal fraco, servidor lento), nenhum desses
 * gatilhos vem: ela agenda sozinha uma nova tentativa (`esperaDaTentativa`), e a espera volta ao começo quando um
 * envio passa. O mesmo vale quando um 5xx deixou uma rota presa (`heldByServer`). Sem rede não tenta nem agenda: quem drena é o aviso de que a conexão voltou (expo-network ou o
 * onlineManager). Wi-Fi sem internet conta como rede: aí a tentativa sai e cai no agendamento acima.
 */
export function useOutboxSync(): void {
  const owner = useOutboxOwner()

  useEffect(() => {
    if (!owner) return
    let current = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let tentativa = 0
    const drain = () => {
      if (timer) clearTimeout(timer)
      timer = undefined
      // Sem rede não tenta: falharia na hora e somaria uma tentativa ao primeiro item a cada ação feita offline.
      // Confere a rede (o aviso do Android pode estar errado); se ela estiver lá, o onlineManager muda e drena.
      if (!onlineManager.isOnline()) {
        reconferirRede()
        return
      }
      drainOutbox(owner, undefined, { isCurrent: () => current })
        .then(result => {
          if (!current) return
          // Rota presa por 5xx: nenhum outro gatilho vem (a rede não muda), então ela também agenda, na mesma escada.
          if (!result.stoppedOnNetwork && !result.heldByServer) {
            tentativa = 0
            return
          }
          if (result.sent > 0) tentativa = 0
          // O envio caiu por rede: confere se o aparelho ainda tem rede (o aviso do Android pode ter vindo errado).
          if (result.stoppedOnNetwork) reconferirRede()
          if (!onlineManager.isOnline() || timer) return
          timer = setTimeout(drain, esperaDaTentativa(tentativa++))
        })
        .catch(() => undefined)
    }
    drain()

    const unsubscribeRequests = subscribeOutboxDrainRequests(drain)

    // A rede voltando pelo estado do app: cobre a reconferência que corrige um "sem rede" errado, que não passa
    // pelo aviso do expo-network abaixo.
    const unsubscribeOnline = onlineManager.subscribe(online => {
      if (!online) return
      tentativa = 0
      drain()
    })

    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') drain()
    })

    // No web o expo-network escuta online/offline; se a plataforma não suportar, só perdemos este gatilho.
    let network: { remove: () => void } | undefined
    try {
      network = Network.addNetworkStateListener(state => {
        if (!state.isConnected) return
        tentativa = 0
        drain()
      })
    } catch {
      network = undefined
    }

    return () => {
      current = false
      if (timer) clearTimeout(timer)
      unsubscribeRequests()
      unsubscribeOnline()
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
