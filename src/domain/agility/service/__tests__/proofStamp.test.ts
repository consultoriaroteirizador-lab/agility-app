import { buildStampLines, formatStampTime, longSideResize } from '../proofStamp'

// Data local construída por componentes: independe do fuso da máquina.
const data = () => new Date(2026, 11, 2, 14, 35, 7)

function comOffset(d: Date, offset: number): Date {
    jest.spyOn(d, 'getTimezoneOffset').mockReturnValue(offset)
    return d
}

afterEach(() => jest.restoreAllMocks())

describe('formatStampTime', () => {
    it('UTC-3', () => {
        expect(formatStampTime(comOffset(data(), 180))).toBe('02/12/2026 14:35:07 (UTC-3)')
    })
    it('offset fracionado UTC+5:30', () => {
        expect(formatStampTime(comOffset(data(), -330))).toBe('02/12/2026 14:35:07 (UTC+5:30)')
    })
    it('UTC+0', () => {
        expect(formatStampTime(comOffset(data(), 0))).toBe('02/12/2026 14:35:07 (UTC+0)')
    })
})

describe('buildStampLines', () => {
    const base = {
        capturedAt: data(),
        coords: { latitude: -23.5978, longitude: -46.6842, accuracy: 12.4 },
        driverName: 'João',
        notasFiscais: [] as Array<string | null | undefined>,
    }

    it('linha 1 começa com AGILITY · ', () => {
        expect(buildStampLines(base)[0].startsWith('AGILITY · ')).toBe(true)
    })
    it('coords com precisão', () => {
        expect(buildStampLines(base)[1]).toBe('-23.59780, -46.68420 (±12 m)')
    })
    it('coords sem precisão', () => {
        const l = buildStampLines({ ...base, coords: { latitude: -23.5978, longitude: -46.6842 } })
        expect(l[1]).toBe('-23.59780, -46.68420')
    })
    it('sem GPS', () => {
        expect(buildStampLines({ ...base, coords: null })[1]).toBe('GPS indisponível')
    })
    it('motorista ausente ou em branco', () => {
        expect(buildStampLines({ ...base, driverName: null })[2]).toBe('Motorista: não identificado')
        expect(buildStampLines({ ...base, driverName: '  ' })[2]).toBe('Motorista: não identificado')
        expect(buildStampLines(base)[2]).toBe('Motorista: João')
    })
    it('NFs normalizadas, sem duplicata e com +N', () => {
        const l = buildStampLines({
            ...base,
            notasFiscais: ['4512', 'NF 4513', 'nf-4514', '4512', null, '4515', '4516'],
        })
        expect(l).toHaveLength(4)
        expect(l[3]).toBe('DOC: NF 4512, 4513, 4514 +2')
    })
    it('prefixo com ponto e º', () => {
        const l = buildStampLines({ ...base, notasFiscais: ['NF. 10', 'Nfº 11'] })
        expect(l[3]).toBe('DOC: NF 10, 11')
    })
    it('prefixo NF-e / NFe / nfe: vira só o número', () => {
        expect(buildStampLines({ ...base, notasFiscais: ['NFe 4512', 'NF-e 4513'] })[3]).toBe('DOC: NF 4512, 4513')
        expect(buildStampLines({ ...base, notasFiscais: ['nfe: 4514', 'NF-e: 4515', 'NFE4516'] })[3]).toBe(
            'DOC: NF 4514, 4515, 4516'
        )
    })
    it('todas vazias: 3 linhas', () => {
        const l = buildStampLines({ ...base, notasFiscais: [null, '', '  ', 'NF'] })
        expect(l).toHaveLength(3)
    })
})

describe('longSideResize', () => {
    it('paisagem', () => expect(longSideResize(4000, 3000)).toEqual({ width: 1024 }))
    it('retrato', () => expect(longSideResize(3000, 4000)).toEqual({ height: 1024 }))
    it('já pequena', () => expect(longSideResize(800, 600)).toBeNull())
})
