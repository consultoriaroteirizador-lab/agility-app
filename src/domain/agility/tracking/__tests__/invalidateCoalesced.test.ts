/**
 * Na reconexão do /monitoring, o servidor reemite os últimos eventos e cada tela pede a releitura das mesmas chaves.
 * Cada `invalidateQueries` cancela a busca em curso e começa outra, mas a requisição cancelada não é abortada (as
 * buscas não usam o sinal): no aparelho em 18/12/2026 saíram 89 GETs no mesmo segundo, a mesma URL até 6 vezes, e o
 * envio da fila esperou 70 s atrás deles (o Android abre poucas conexões por servidor).
 */
import { QueryClient } from '@tanstack/react-query'

import { INVALIDATE_COALESCE_MS, invalidateCoalesced } from '../invalidateCoalesced'

let qc: QueryClient
beforeEach(() => {
    jest.useFakeTimers()
    qc = new QueryClient()
})
afterEach(() => {
    jest.useRealTimers()
    qc.clear()
})

describe('invalidateCoalesced', () => {
    it('vários pedidos na mesma janela releem cada chave uma vez, no fim da janela', () => {
        const invalidate = jest.spyOn(qc, 'invalidateQueries')
        for (let i = 0; i < 50; i++) {
            invalidateCoalesced(qc, [['routings', 'r1'], ['routings', 'map-data', 'r1']])
            invalidateCoalesced(qc, [['routings']])
        }
        expect(invalidate).not.toHaveBeenCalled()

        jest.advanceTimersByTime(INVALIDATE_COALESCE_MS)

        expect(invalidate.mock.calls.map(c => c[0]?.queryKey)).toEqual([
            ['routings', 'r1'],
            ['routings', 'map-data', 'r1'],
            ['routings'],
        ])
    })

    it('um pedido depois da janela abre outra (o evento ao vivo não se perde)', () => {
        const invalidate = jest.spyOn(qc, 'invalidateQueries')
        invalidateCoalesced(qc, [['routings', 'r1']])
        jest.advanceTimersByTime(INVALIDATE_COALESCE_MS)
        invalidateCoalesced(qc, [['routings', 'r1']])
        jest.advanceTimersByTime(INVALIDATE_COALESCE_MS)
        expect(invalidate).toHaveBeenCalledTimes(2)
    })

    it('a janela conta do primeiro pedido: eventos seguidos não adiam a releitura para sempre', () => {
        const invalidate = jest.spyOn(qc, 'invalidateQueries')
        invalidateCoalesced(qc, [['routings', 'r1']])
        jest.advanceTimersByTime(INVALIDATE_COALESCE_MS - 1)
        invalidateCoalesced(qc, [['routings', 'r1']])
        jest.advanceTimersByTime(1)
        expect(invalidate).toHaveBeenCalledTimes(1)
    })

    it('cada QueryClient tem a sua janela', () => {
        const outro = new QueryClient()
        const a = jest.spyOn(qc, 'invalidateQueries')
        const b = jest.spyOn(outro, 'invalidateQueries')
        invalidateCoalesced(qc, [['routings']])
        invalidateCoalesced(outro, [['routings']])
        jest.advanceTimersByTime(INVALIDATE_COALESCE_MS)
        expect(a).toHaveBeenCalledTimes(1)
        expect(b).toHaveBeenCalledTimes(1)
        outro.clear()
    })
})
