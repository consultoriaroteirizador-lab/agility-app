import type { QueryClient } from '@tanstack/react-query'

/** Janela em que as releituras pedidas pelo /monitoring se juntam. Curta: o dado ao vivo chega em até meio segundo. */
export const INVALIDATE_COALESCE_MS = 500

interface Pending {
    keys: Map<string, readonly unknown[]>
}

const pending = new WeakMap<QueryClient, Pending>()

/** `prefix` cobre `key` quando é mais curta e igual a ela elemento a elemento: invalidar `prefix` já relê `key`. */
function covers(prefix: readonly unknown[], key: readonly unknown[]): boolean {
    return prefix.length < key.length && prefix.every((part, i) => JSON.stringify(part) === JSON.stringify(key[i]))
}

/**
 * Tira do lote as chaves já cobertas por um prefixo dele. Invalidar `['services']` e depois `['services', 'routing', id]`
 * não relê duas vezes "a mesma coisa": a segunda cancela a busca que a primeira começou, sem abortar o HTTP, e busca
 * de novo. Com o `['routings']` do LocationTrackingProvider e o `['services']` do useRouteLiveSync no mesmo lote, cada
 * rota saía 2 vezes (aparelho, 20/12/2026).
 */
function withoutCoveredKeys(keys: readonly (readonly unknown[])[]): (readonly unknown[])[] {
    return keys.filter(key => !keys.some(other => covers(other, key)))
}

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
            for (const queryKey of withoutCoveredKeys([...created.keys.values()])) void qc.invalidateQueries({ queryKey: [...queryKey] })
        }, INVALIDATE_COALESCE_MS)
        entry = created
    }
    for (const key of keys) entry.keys.set(JSON.stringify(key), key)
}
