import { Image } from 'react-native'

import * as ImageManipulator from 'expo-image-manipulator'

import { compressImage } from '../serviceUploadUtils'

jest.mock('@/api/apiConfig', () => ({ apiAgility: { post: jest.fn() } }))
jest.mock('expo-image-manipulator', () => ({
    manipulateAsync: jest.fn(),
    SaveFormat: { JPEG: 'jpeg' },
}))

const manipulate = ImageManipulator.manipulateAsync as jest.Mock

function getSize(impl: (ok: (w: number, h: number) => void, fail: (e: unknown) => void) => void) {
    jest.spyOn(Image, 'getSize').mockImplementation(((_u: string, ok: any, fail: any) => impl(ok, fail)) as any)
}

beforeEach(() => {
    manipulate.mockReset().mockResolvedValue({ uri: 'out.jpg', width: 1024, height: 768 })
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

describe('compressImage', () => {
    it('reduz só o lado maior (paisagem)', async () => {
        getSize((ok) => ok(4000, 3000))
        expect(await compressImage('in.jpg')).toBe('out.jpg')
        expect(manipulate).toHaveBeenCalledWith('in.jpg', [{ resize: { width: 1024 } }], expect.anything())
    })
    it('reduz só o lado maior (retrato)', async () => {
        getSize((ok) => ok(3000, 4000))
        await compressImage('in.jpg')
        expect(manipulate.mock.calls[0][1]).toEqual([{ resize: { height: 1024 } }])
    })
    it('foto pequena só recomprime', async () => {
        getSize((ok) => ok(800, 600))
        await compressImage('in.jpg')
        expect(manipulate.mock.calls[0][1]).toEqual([])
    })
    it('getSize falha: redimensiona só pela largura', async () => {
        getSize((_ok, fail) => fail(new Error('x')))
        await compressImage('in.jpg')
        expect(manipulate.mock.calls[0][1]).toEqual([{ resize: { width: 1024 } }])
    })
    it('manipulateAsync falha: devolve a original', async () => {
        getSize((ok) => ok(4000, 3000))
        manipulate.mockImplementation(() => Promise.reject(new Error('boom')))
        expect(await compressImage('in.jpg')).toBe('in.jpg')
    })
})
