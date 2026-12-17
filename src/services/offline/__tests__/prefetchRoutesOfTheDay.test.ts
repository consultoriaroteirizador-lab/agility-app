import { QueryClient, onlineManager } from '@tanstack/react-query'

import { RoutingStatus } from '@/domain/agility/routing/dto/types'

import { prefetchRouteForOffline, prefetchSharedForOffline } from '../prefetchRouteForOffline'
import {
  REPREFETCH_MS,
  prefetchRoutesOfTheDay,
  resetRoutesOfTheDayPrefetch,
  routesToKeepOffline,
  type RouteOfTheDay,
} from '../prefetchRoutesOfTheDay'

jest.mock('../prefetchRouteForOffline', () => ({ prefetchRouteForOffline: jest.fn(), prefetchSharedForOffline: jest.fn() }))
const mockPrefetch = prefetchRouteForOffline as jest.Mock
const mockShared = prefetchSharedForOffline as jest.Mock

// 17/12/2026 às 10:00 locais.
const NOW = new Date(2026, 11, 17, 10, 0, 0)

function route(id: string, status: RoutingStatus, extra: Partial<RouteOfTheDay> = {}): RouteOfTheDay {
  return { id, status, date: '2026-12-17T00:00:00.000Z', updatedAt: '2026-12-17T08:00:00.000Z', ...extra }
}

describe('routesToKeepOffline', () => {
  it('guarda a rota em andamento e as atribuídas de hoje; deixa de fora as de outro dia', () => {
    const routes = [
      route('amanha', RoutingStatus.ASSIGNED, { date: '2026-12-18T00:00:00.000Z' }),
      route('hoje', RoutingStatus.ASSIGNED),
      route('andamento', RoutingStatus.IN_PROGRESS, { date: '2026-12-16T00:00:00.000Z' }),
      route('concluida', RoutingStatus.COMPLETED),
    ]
    expect(routesToKeepOffline(routes, NOW)).toEqual(['andamento', 'hoje'])
  })

  it('atribuída atrasada (de ontem, ainda não iniciada) também vai', () => {
    expect(routesToKeepOffline([route('ontem', RoutingStatus.ASSIGNED, { date: '2026-12-16T00:00:00.000Z' })], NOW)).toEqual(['ontem'])
  })

  it('o dia da rota é o dia LOCAL: meia-noite UTC de amanhã não vira hoje em UTC-3', () => {
    // 2026-12-18T00:00Z lido como instante seria 17/12 21:00 em UTC-3 (o globalSetup pina o fuso).
    expect(routesToKeepOffline([route('amanha', RoutingStatus.ASSIGNED, { date: '2026-12-18T00:00:00.000Z' })], NOW)).toEqual([])
  })

  it('início planejado vence o dia: planejada para amanhã fica de fora mesmo com date de hoje', () => {
    const r = route('planejada', RoutingStatus.ASSIGNED, { plannedStartAt: new Date(2026, 11, 18, 7, 0).toISOString() })
    expect(routesToKeepOffline([r], NOW)).toEqual([])
  })
})

describe('prefetchRoutesOfTheDay', () => {
  const qc = new QueryClient()

  beforeEach(() => {
    mockPrefetch.mockReset().mockResolvedValue(undefined)
    mockShared.mockReset().mockResolvedValue(undefined)
    resetRoutesOfTheDayPrefetch()
    onlineManager.setOnline(true)
  })
  afterAll(() => onlineManager.setOnline(true))

  it('baixa cada rota do dia, uma por vez, com o dono da fila', async () => {
    const routes = [route('a', RoutingStatus.IN_PROGRESS), route('b', RoutingStatus.ASSIGNED), route('c', RoutingStatus.ASSIGNED, { date: '2026-12-20T00:00:00.000Z' })]
    await prefetchRoutesOfTheDay(qc, routes, { owner: 'dono', now: NOW })
    expect(mockPrefetch.mock.calls.map(c => c[1])).toEqual(['a', 'b'])
    expect(mockPrefetch).toHaveBeenCalledWith(qc, 'a', { owner: 'dono', skipShared: true })
  })

  // Na abertura de 17/12, com 3 rotas, a lista de rotas e o contexto de abastecimento saíam uma vez por rota.
  it('o que não depende da rota é baixado uma vez só, antes das rotas', async () => {
    const routes = [route('a', RoutingStatus.IN_PROGRESS), route('b', RoutingStatus.ASSIGNED), route('c', RoutingStatus.ASSIGNED)]
    await prefetchRoutesOfTheDay(qc, routes, { owner: 'dono', now: NOW })
    expect(mockShared).toHaveBeenCalledTimes(1)
    expect(mockShared).toHaveBeenCalledWith(qc, { owner: 'dono' })
    expect(mockShared.mock.invocationCallOrder[0]).toBeLessThan(mockPrefetch.mock.invocationCallOrder[0])
    expect(mockPrefetch.mock.calls.every(c => c[2]?.skipShared === true)).toBe(true)
  })

  it('nada a baixar: nem a parte comum sai', async () => {
    const r = route('a', RoutingStatus.ASSIGNED)
    await prefetchRoutesOfTheDay(qc, [r], { now: NOW })
    await prefetchRoutesOfTheDay(qc, [r], { now: new Date(NOW.getTime() + 1000) })
    expect(mockShared).toHaveBeenCalledTimes(1)
  })

  it('falha na parte comum não impede as rotas', async () => {
    mockShared.mockRejectedValueOnce(new Error('falhou'))
    await prefetchRoutesOfTheDay(qc, [route('a', RoutingStatus.ASSIGNED)], { now: NOW })
    expect(mockPrefetch).toHaveBeenCalledTimes(1)
  })

  it('sem rede não baixa nada', async () => {
    onlineManager.setOnline(false)
    await prefetchRoutesOfTheDay(qc, [route('a', RoutingStatus.ASSIGNED)], { now: NOW })
    expect(mockPrefetch).not.toHaveBeenCalled()
  })

  it('a mesma rota sem mudança não é baixada de novo antes do intervalo; mudou no servidor, baixa na hora', async () => {
    const r = route('a', RoutingStatus.ASSIGNED)
    await prefetchRoutesOfTheDay(qc, [r], { now: NOW })
    await prefetchRoutesOfTheDay(qc, [r], { now: new Date(NOW.getTime() + REPREFETCH_MS - 1) })
    expect(mockPrefetch).toHaveBeenCalledTimes(1)

    await prefetchRoutesOfTheDay(qc, [{ ...r, updatedAt: '2026-12-17T09:00:00.000Z' }], { now: new Date(NOW.getTime() + 1000) })
    expect(mockPrefetch).toHaveBeenCalledTimes(2)

    await prefetchRoutesOfTheDay(qc, [{ ...r, updatedAt: '2026-12-17T09:00:00.000Z' }], { now: new Date(NOW.getTime() + 1000 + REPREFETCH_MS) })
    expect(mockPrefetch).toHaveBeenCalledTimes(3)
  })

  it('erro numa rota não impede as outras, e a que falhou é tentada de novo na próxima vez', async () => {
    mockPrefetch.mockRejectedValueOnce(new Error('falhou'))
    const routes = [route('a', RoutingStatus.IN_PROGRESS), route('b', RoutingStatus.ASSIGNED)]
    await prefetchRoutesOfTheDay(qc, routes, { now: NOW })
    expect(mockPrefetch.mock.calls.map(c => c[1])).toEqual(['a', 'b'])

    await prefetchRoutesOfTheDay(qc, routes, { now: new Date(NOW.getTime() + 1000) })
    expect(mockPrefetch.mock.calls.map(c => c[1])).toEqual(['a', 'b', 'a'])
  })
})
