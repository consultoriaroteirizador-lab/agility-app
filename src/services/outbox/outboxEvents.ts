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
