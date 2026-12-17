import { QueryClient, onlineManager } from '@tanstack/react-query'
import { dehydrate } from '@tanstack/react-query'

import { driverService } from '@/domain/agility/driver/driverService'
import { formGroupService } from '@/domain/agility/form-group/formGroupService'
import { fuelEntryAPI } from '@/domain/agility/fuelEntry/fuelEntryAPI'
import { orderOccurrenceReasonService } from '@/domain/agility/order-occurrence-reason/orderOccurrenceReasonService'
import { routingService } from '@/domain/agility/routing/routingService'
import { serviceService } from '@/domain/agility/service/serviceService'
import { saveFuelContextMirror } from '@/services/storage/fuelContextStorage'
import { saveOccurrenceReasonsMirror } from '@/services/storage/occurrenceReasonsStorage'


import { prefetchRouteForOffline, prefetchSharedForOffline } from '../prefetchRouteForOffline'
import { shouldPersistQuery } from '../routePersistPolicy'

jest.mock('@/domain/agility/routing/routingService', () => ({
  routingService: { findMyRoutings: jest.fn(), findById: jest.fn(), getMapData: jest.fn(), findPendingReturns: jest.fn(), findNonDelivered: jest.fn() },
}))
jest.mock('@/domain/agility/service/serviceService', () => ({
  serviceService: { findByRoutingId: jest.fn(), findOne: jest.fn(), getLines: jest.fn() },
}))
jest.mock('@/domain/agility/form-group/formGroupService', () => ({ formGroupService: { findOne: jest.fn() } }))
jest.mock('@/domain/agility/order-occurrence-reason/orderOccurrenceReasonService', () => ({
  orderOccurrenceReasonService: { findAllActive: jest.fn() },
}))
jest.mock('@/domain/agility/driver/driverService', () => ({ driverService: { getMe: jest.fn() } }))
jest.mock('@/domain/agility/fuelEntry/fuelEntryAPI', () => ({ fuelEntryAPI: { getContext: jest.fn() } }))
jest.mock('@/services/storage/occurrenceReasonsStorage', () => ({ saveOccurrenceReasonsMirror: jest.fn() }))
jest.mock('@/services/storage/fuelContextStorage', () => ({ saveFuelContextMirror: jest.fn() }))

const mockRouting = routingService as unknown as Record<string, jest.Mock>
const mockService = serviceService as unknown as Record<string, jest.Mock>
const mockForm = formGroupService as unknown as Record<string, jest.Mock>
const mockReasons = orderOccurrenceReasonService as unknown as Record<string, jest.Mock>
const mockDriver = driverService as unknown as Record<string, jest.Mock>
const mockFuel = fuelEntryAPI as unknown as Record<string, jest.Mock>
const mockSaveReasons = saveOccurrenceReasonsMirror as jest.Mock
const mockSaveFuel = saveFuelContextMirror as jest.Mock

const ok = <T,>(result: T) => Promise.resolve({ result })

describe('prefetchRouteForOffline', () => {
  let qc: QueryClient
  beforeEach(() => {
    jest.clearAllMocks()
    qc = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
    onlineManager.setOnline(true)
    mockRouting.findMyRoutings.mockReturnValue(ok([]))
    mockRouting.findById.mockReturnValue(ok({ id: 'r1' }))
    mockRouting.getMapData.mockReturnValue(ok({ services: [] }))
    mockRouting.findPendingReturns.mockReturnValue(ok([]))
    mockRouting.findNonDelivered.mockResolvedValue([])
    mockService.findByRoutingId.mockReturnValue(ok([{ id: 's1' }, { id: 's2' }, { id: 's3' }]))
    mockService.findOne.mockImplementation((id: string) => ok({ id, serviceType: 'DELIVERY', formGroupIds: id === 's1' ? ['f1'] : [] }))
    mockService.getLines.mockReturnValue(ok([]))
    mockForm.findOne.mockReturnValue(ok({ id: 'f1' }))
    mockReasons.findAllActive.mockReturnValue(ok([{ id: 'o1' }]))
    mockDriver.getMe.mockReturnValue(ok({ id: 'd1' }))
    mockFuel.getContext.mockResolvedValue({ plate: 'ABC' })
  })
  afterEach(() => { qc.clear() })

  it('com skipShared baixa só o que é da rota (a pré-carga do dia busca o resto uma vez)', async () => {
    await prefetchRouteForOffline(qc, 'r1', { owner: 't:u', skipShared: true })
    expect(mockRouting.findById).toHaveBeenCalledWith('r1')
    expect(mockService.findByRoutingId).toHaveBeenCalledWith('r1')
    expect(mockRouting.findMyRoutings).not.toHaveBeenCalled()
    expect(mockReasons.findAllActive).not.toHaveBeenCalled()
    expect(mockDriver.getMe).not.toHaveBeenCalled()
    expect(mockFuel.getContext).not.toHaveBeenCalled()
  })

  it('a parte comum baixa lista, motivos, motorista e o espelho do abastecimento', async () => {
    await prefetchSharedForOffline(qc, { owner: 't:u' })
    expect(qc.getQueryData(['routings', 'my-routings', 'ACTIVE'])).toBeDefined()
    expect(mockReasons.findAllActive).toHaveBeenCalledTimes(2)
    expect(mockDriver.getMe).toHaveBeenCalledTimes(1)
    expect(mockSaveFuel).toHaveBeenCalledWith('t:u', expect.anything())
    expect(mockRouting.findById).not.toHaveBeenCalled()
  })

  it('enche o cache com as mesmas chaves das telas', async () => {
    await prefetchRouteForOffline(qc, 'r1', { owner: 't:u' })
    const has = (key: unknown[]) => qc.getQueryData(key) !== undefined
    // Só as rotas atribuídas e em andamento: a lista completa é o histórico, pesado e inútil offline.
    expect(has(['routings', 'my-routings', 'ACTIVE'])).toBe(true)
    expect(has(['routings', 'my-routings', undefined])).toBe(false)
    expect(mockRouting.findMyRoutings).toHaveBeenCalledWith({ statuses: ['ASSIGNED', 'IN_PROGRESS'] })
    expect(has(['routings', 'r1'])).toBe(true)
    expect(has(['routings', 'map-data', 'r1'])).toBe(true)
    expect(has(['routings', 'pending-returns', 'r1'])).toBe(true)
    expect(has(['routings', 'non-delivered', 'r1'])).toBe(true)
    expect(has(['services', 'routing', 'r1'])).toBe(true)
    for (const id of ['s1', 's2', 's3']) {
      expect(has(['services', id])).toBe(true)
      expect(has(['serviceLines', id, 'items'])).toBe(true)
    }
    expect(has(['form-groups', 'f1'])).toBe(true)
    expect(has(['order-occurrence-reasons', 'LAST_MILE'])).toBe(true)
    expect(has(['order-occurrence-reasons', 'TRANSFER'])).toBe(true)
    expect(has(['driver', 'me'])).toBe(true)
    expect(mockService.findOne).toHaveBeenCalledTimes(3)
    expect(mockSaveReasons).toHaveBeenCalledWith([{ id: 'o1' }], 'LAST_MILE')
  })

  it('o que foi pré-carregado sobrevive a mais de 5 min sem observador, na memória e no estado gravado', async () => {
    jest.useFakeTimers()
    qc.clear()
    qc = new QueryClient() // gcTime padrão (5 min), como o do app
    try {
      await prefetchRouteForOffline(qc, 'r1', { owner: 't:u' })
      await jest.advanceTimersByTimeAsync(6 * 60_000)
      for (const key of [['services', 's1'], ['serviceLines', 's1', 'items'], ['form-groups', 'f1'], ['order-occurrence-reasons', 'LAST_MILE'], ['routings', 'map-data', 'r1'], ['driver', 'me']]) {
        expect(qc.getQueryData(key)).toBeDefined()
      }
      const gravadas = dehydrate(qc, { shouldDehydrateQuery: shouldPersistQuery }).queries.map(q => JSON.stringify(q.queryKey))
      expect(gravadas).toContain(JSON.stringify(['services', 's1']))
      expect(gravadas).toContain(JSON.stringify(['form-groups', 'f1']))
    } finally {
      jest.useRealTimers()
    }
  })

  it('pré-rota pendente: guarda o formulário pré-rota na mesma chave que a tela lê', async () => {
    mockRouting.findById.mockReturnValue(ok({ id: 'r1', preRouteForm: { formGroupId: 'fg-pre', formGroupName: 'Saída', status: 'PENDING' } }))
    mockForm.findOne.mockImplementation((id: string) => ok({ id }))
    await prefetchRouteForOffline(qc, 'r1', { owner: 't:u' })
    expect(mockForm.findOne).toHaveBeenCalledWith('fg-pre')
    expect(qc.getQueryData(['form-groups', 'fg-pre'])).toEqual({ result: { id: 'fg-pre' } })
    const gravadas = dehydrate(qc, { shouldDehydrateQuery: shouldPersistQuery }).queries.map(q => JSON.stringify(q.queryKey))
    expect(gravadas).toContain(JSON.stringify(['form-groups', 'fg-pre']))
  })

  it.each(['ANSWERED', 'WAIVED'])('pré-rota %s: não busca o formulário pré-rota', async status => {
    mockRouting.findById.mockReturnValue(ok({ id: 'r1', preRouteForm: { formGroupId: 'fg-pre', formGroupName: 'Saída', status } }))
    await prefetchRouteForOffline(qc, 'r1', { owner: 't:u' })
    expect(mockForm.findOne).not.toHaveBeenCalledWith('fg-pre')
  })

  it('grava o espelho do contexto de abastecimento com o dono', async () => {
    await prefetchRouteForOffline(qc, 'r1', { owner: 't:u' })
    expect(mockSaveFuel).toHaveBeenCalledWith('t:u', { plate: 'ABC' })
  })

  it('guarda o contexto de abastecimento na chave que a tela lê, e não busca duas vezes', async () => {
    // Antes ia direto na API, fora do cache: o useFuelEntryContext não via a resposta e buscava de novo
    // (duas chamadas a /fuel-entries/me/context na mesma abertura, 17/12/2026).
    await prefetchSharedForOffline(qc, { owner: 't:u' })
    expect(qc.getQueryData(['fuel-entries', 'context'])).toEqual({ plate: 'ABC' })
    await qc.fetchQuery({ queryKey: ['fuel-entries', 'context'], queryFn: mockFuel.getContext, staleTime: 60_000 })
    expect(mockFuel.getContext).toHaveBeenCalledTimes(1)
  })

  it('sem dono, não grava o espelho', async () => {
    await prefetchRouteForOffline(qc, 'r1')
    expect(mockSaveFuel).not.toHaveBeenCalled()
  })

  it('não lança quando uma busca falha e segue com as demais', async () => {
    mockService.findOne.mockImplementation((id: string) => id === 's2' ? Promise.reject(new Error('boom')) : ok({ id, serviceType: 'DELIVERY' }))
    mockRouting.getMapData.mockRejectedValue(new Error('x'))
    await expect(prefetchRouteForOffline(qc, 'r1', { owner: 't:u' })).resolves.toBeUndefined()
    expect(qc.getQueryData(['services', 's3'])).toBeDefined()
    expect(qc.getQueryData(['driver', 'me'])).toBeDefined()
  })

  it('offline não faz nada', async () => {
    onlineManager.setOnline(false)
    await prefetchRouteForOffline(qc, 'r1', { owner: 't:u' })
    expect(mockRouting.findById).not.toHaveBeenCalled()
    expect(mockSaveFuel).not.toHaveBeenCalled()
  })

  it('no máximo 4 em paralelo', async () => {
    let running = 0
    let peak = 0
    const slow = <T,>(v: T) => new Promise<T>(res => {
      running++; peak = Math.max(peak, running)
      setTimeout(() => { running--; res(v) }, 5)
    })
    mockRouting.findById.mockImplementation(() => slow({ result: {} }))
    mockRouting.getMapData.mockImplementation(() => slow({ result: {} }))
    mockRouting.findPendingReturns.mockImplementation(() => slow({ result: [] }))
    mockRouting.findNonDelivered.mockImplementation(() => slow([]))
    mockDriver.getMe.mockImplementation(() => slow({ result: {} }))
    mockService.findOne.mockImplementation((id: string) => slow({ result: { id, serviceType: 'DELIVERY' } }))
    await prefetchRouteForOffline(qc, 'r1', { owner: 't:u' })
    expect(peak).toBeLessThanOrEqual(4)
    expect(peak).toBeGreaterThan(1)
  })
})
