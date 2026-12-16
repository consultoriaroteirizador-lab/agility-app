import { onlineManager } from '@tanstack/react-query'
import * as Network from 'expo-network'

/**
 * Liga o estado da rede ao React Query: sem rede as queries pausam (mantendo o cache) e o polling
 * (`refetchInterval`) para, em vez de disparar uma sequência de erros.
 *
 * `isConnected` só diz que há uma interface de rede: wifi sem internet conta como online.
 */
export function setupOnlineManager(): void {
  onlineManager.setEventListener(setOnline => {
    // Se a plataforma não suportar o listener, o React Query segue com o padrão (online).
    try {
      // O listener não emite o estado inicial: sem esta leitura, um app aberto sem rede se acharia online.
      Network.getNetworkStateAsync()
        .then(state => setOnline(!!state.isConnected))
        .catch(() => undefined)
      const subscription = Network.addNetworkStateListener(state => {
        setOnline(!!state.isConnected)
      })
      return () => subscription.remove()
    } catch {
      return () => undefined
    }
  })
}
