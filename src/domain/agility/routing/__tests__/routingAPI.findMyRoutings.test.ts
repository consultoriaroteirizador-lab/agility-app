/**
 * A home pede só as rotas atribuídas e em andamento. Sem o filtro, cada abertura do app baixava o histórico
 * inteiro do motorista (159 rotas, ~285 KB no dev em 17/12/2026).
 */

import { apiAgility } from '@/api/apiConfig'

import { RoutingStatus } from '../dto/types'
import { routingAPI } from '../routingAPI'
import { findMyActiveRoutings } from '../useCase/useFindMyRoutings'

jest.mock('@/api/apiConfig', () => ({
    apiAgility: { get: jest.fn() },
}))

const mockedGet = apiAgility.get as jest.Mock

describe('routingAPI.findMyRoutings', () => {
    beforeEach(() => {
        mockedGet.mockReset()
        mockedGet.mockResolvedValue({ data: { success: true, result: [] } })
    })

    it('manda várias situações num status só, separadas por vírgula', async () => {
        await routingAPI.findMyRoutings({ statuses: [RoutingStatus.ASSIGNED, RoutingStatus.IN_PROGRESS] })

        expect(mockedGet).toHaveBeenCalledWith('/routings/my-routings', { params: { status: 'ASSIGNED,IN_PROGRESS' } })
    })

    it('mantém o status único da tela de equipe', async () => {
        await routingAPI.findMyRoutings({ status: RoutingStatus.IN_PROGRESS })

        expect(mockedGet).toHaveBeenCalledWith('/routings/my-routings', { params: { status: 'IN_PROGRESS' } })
    })

    it('sem filtro (Histórico) não manda status', async () => {
        await routingAPI.findMyRoutings()

        expect(mockedGet).toHaveBeenCalledWith('/routings/my-routings', { params: {} })
    })

    it('a lista da home pede atribuídas e em andamento', async () => {
        await findMyActiveRoutings()

        expect(mockedGet).toHaveBeenCalledWith('/routings/my-routings', { params: { status: 'ASSIGNED,IN_PROGRESS' } })
    })
})
