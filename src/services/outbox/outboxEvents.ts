const listeners = new Set<() => void>()

/** Avisa a UI a cada mudança na fila, qualquer que seja a store ativa. */
export function subscribeOutbox(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function notifyOutboxChanged(): void {
  listeners.forEach(listener => listener())
}

const drainListeners = new Set<() => void>()

/**
 * Pedidos de drenagem, à parte das mudanças da fila: quem drena escuta só isto. Se escutasse as mudanças, o
 * próprio markSent/bumpAttempt da drenagem pediria outra, em laço.
 */
export function subscribeOutboxDrainRequests(listener: () => void): () => void {
  drainListeners.add(listener)
  return () => {
    drainListeners.delete(listener)
  }
}

/** Pede uma drenagem agora (depois de enfileirar, ao puxar para atualizar); sem sessão montada, ninguém escuta. */
export function requestOutboxDrain(): void {
  drainListeners.forEach(listener => listener())
}
