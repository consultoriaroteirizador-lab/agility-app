import type { QueryClient } from '@tanstack/react-query'

/** Janela em que as releituras pedidas pelo /monitoring se juntam. Curta: o dado ao vivo chega em até meio segundo. */
export const INVALIDATE_COALESCE_MS = 500

interface Pending {
    keys: Map<string, readonly unknown[]>
}

const pending = new WeakMap<QueryClient, Pending>()

/**
 * Relê as chaves no fim de uma janela curta, uma vez cada, juntando os pedidos que chegarem nela.
 *
 * Para as releituras disparadas pelo WebSocket: na reconexão o servidor reemite os últimos eventos e várias telas
 * pedem as mesmas chaves ao mesmo tempo. Cada `invalidateQueries` direto cancela a busca em curso e começa outra, mas
 * a requisição cancelada não é abortada (as buscas não usam o sinal), e a mesma URL saía até 6 vezes no mesmo segundo
 * (89 GETs no aparelho em 18/12/2026). A janela conta do primeiro pedido, então eventos seguidos não adiam a releitura.
 */
export function invalidateCoalesced(qc: QueryClient, keys: readonly (readonly unknown[])[]): void {
    let entry = pending.get(qc)
    if (!entry) {
        const created: Pending = { keys: new Map() }
        pending.set(qc, created)
        setTimeout(() => {
            pending.delete(qc)
            for (const queryKey of created.keys.values()) void qc.invalidateQueries({ queryKey: [...queryKey] })
        }, INVALIDATE_COALESCE_MS)
        entry = created
    }
    for (const key of keys) entry.keys.set(JSON.stringify(key), key)
}
