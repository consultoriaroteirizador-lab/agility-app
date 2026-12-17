import { onlineManager } from '@tanstack/react-query'
import * as Network from 'expo-network'

/**
 * Releituras depois de cada aviso de mudança de rede. No Android o `expo-network` lê a rede ativa dentro do
 * `onLost`, quando ela ainda pode ser a que está caindo: ao ligar o modo avião (wifi e 5G caem quase juntos) o
 * último aviso podia dizer "conectado" e nenhum outro vinha, e o app ficava online sem rede (teste de 17/12).
 */
export const RELEITURAS_MS = [1_500, 5_000]

let aplicar: ((online: boolean) => void) | undefined

/** Lê o estado da rede de novo e corrige o `onlineManager`. Para quem viu um envio cair por rede. */
export function reconferirRede(): void {
  const set = aplicar
  if (!set) return
  Network.getNetworkStateAsync()
    .then(state => set(!!state.isConnected))
    .catch(() => undefined)
}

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
      aplicar = setOnline
      const timers = new Set<ReturnType<typeof setTimeout>>()
      // O listener não emite o estado inicial: sem esta leitura, um app aberto sem rede se acharia online.
      reconferirRede()
      const subscription = Network.addNetworkStateListener(state => {
        setOnline(!!state.isConnected)
        timers.forEach(clearTimeout)
        timers.clear()
        for (const ms of RELEITURAS_MS) {
          const timer = setTimeout(() => {
            timers.delete(timer)
            reconferirRede()
          }, ms)
          timers.add(timer)
        }
      })
      return () => {
        if (aplicar === setOnline) aplicar = undefined
        timers.forEach(clearTimeout)
        subscription.remove()
      }
    } catch {
      return () => undefined
    }
  })
}
