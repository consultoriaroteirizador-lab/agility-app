import { onlineManager } from '@tanstack/react-query'
import * as Network from 'expo-network'

/**
 * Liga o estado da rede ao React Query: sem rede as queries pausam (mantendo o cache) e o polling
 * (`refetchInterval`) para, em vez de disparar uma sequência de erros.
 */
export function setupOnlineManager(): void {
  onlineManager.setEventListener(setOnline => {
    // Se a plataforma não suportar o listener, o React Query segue com o padrão (online).
    try {
      const subscription = Network.addNetworkStateListener(state => {
        setOnline(!!state.isConnected)
      })
      return () => subscription.remove()
    } catch {
      return () => undefined
    }
  })
}
