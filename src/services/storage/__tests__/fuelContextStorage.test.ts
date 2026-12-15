import type { FuelEntryContext } from '@/domain/agility/fuelEntry/dto/types'

import { loadFuelContextMirror, saveFuelContextMirror } from '../fuelContextStorage'
import { storage } from '../storage'

jest.mock('../storage', () => ({ storage: { getItem: jest.fn(), setItem: jest.fn(), removeItem: jest.fn() } }))
const mocked = storage as jest.Mocked<typeof storage>

const CTX = { vehicleId: 'v1', plate: 'ABC1D23', defaultFuelType: 'DIESEL', lastOdometerKm: 48000, rechargeOnly: false } as FuelEntryContext

describe('fuelContextStorage', () => {
    beforeEach(() => jest.clearAllMocks())

    it('grava sob a chave do dono', async () => {
        await saveFuelContextMirror('t:u', CTX)
        expect(mocked.setItem).toHaveBeenCalledWith('fuel-context:cache:t:u', CTX)
    })

    it('lê da chave do dono; outro dono não vê', async () => {
        mocked.getItem.mockResolvedValueOnce(CTX)
        await expect(loadFuelContextMirror('t:u')).resolves.toEqual(CTX)
        expect(mocked.getItem).toHaveBeenCalledWith('fuel-context:cache:t:u')
    })

    it('falha de storage nunca lança: grava em silêncio, lê como ausente', async () => {
        mocked.setItem.mockRejectedValueOnce(new Error('x'))
        mocked.getItem.mockRejectedValueOnce(new Error('x'))
        await expect(saveFuelContextMirror('t:u', CTX)).resolves.toBeUndefined()
        await expect(loadFuelContextMirror('t:u')).resolves.toBeNull()
    })
})
