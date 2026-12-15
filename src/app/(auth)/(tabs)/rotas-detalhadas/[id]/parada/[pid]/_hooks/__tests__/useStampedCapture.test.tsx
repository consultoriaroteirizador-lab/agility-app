import React from 'react';

import type { ImagePickerAsset } from 'expo-image-picker';
import TestRenderer, { act } from 'react-test-renderer';

import type { ServiceResponse } from '@/domain/agility/service/dto';
import { ServiceType } from '@/domain/agility/service/dto/types';
import { buildStampLines } from '@/domain/agility/service/proofStamp';

import { getStampCoords } from '../getStampCoords';
import { stampFlowFor, useStampedCapture } from '../useStampedCapture';

let mockMe: unknown = null;
jest.mock('@/domain/agility/driver/useCase', () => ({ useGetMe: () => ({ me: mockMe }) }));
jest.mock('../getStampCoords', () => ({ getStampCoords: jest.fn() }));
jest.mock('@/domain/agility/service/proofStamp', () => ({ buildStampLines: jest.fn() }));
const mockStampAsset = jest.fn();
jest.mock('@/components/ProofStamp/useProofStamper', () => ({
    useProofStamper: () => ({ stampAsset: mockStampAsset, canvas: null }),
}));

const mockCoords = getStampCoords as jest.Mock;
const mockLines = buildStampLines as jest.Mock;

const ASSET = { uri: 'file://camera.jpg', width: 3000, height: 4000 } as ImagePickerAsset;

function meCom(stamp: boolean) {
    return {
        firstName: 'João',
        lastName: 'Silva',
        companyFeatures: { completionRequirements: { delivery: { photos: { mode: 'REQUIRED', min: 1, stamp } } } },
    };
}

const PEDIDOS = [
    { id: 'a', notaFiscal: '123' },
    { id: 'b', notaFiscal: null },
    { id: 'c', notaFiscal: '456' },
] as unknown as ServiceResponse[];

function montar(flow: 'entrega' | 'coleta' | 'servico') {
    let api!: ReturnType<typeof useStampedCapture>;
    function Probe() {
        api = useStampedCapture(flow, PEDIDOS, 'pedido-a');
        return null;
    }
    act(() => {
        TestRenderer.create(<Probe />);
    });
    return api;
}

describe('useStampedCapture', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('stamp desligado → processCapture undefined', () => {
        mockMe = meCom(false);
        const api = montar('entrega');
        expect(api.enabled).toBe(false);
        expect(api.processCapture).toBeUndefined();
    });

    it('stamp ligado em OUTRO fluxo não liga este', () => {
        mockMe = meCom(true);
        expect(montar('coleta').processCapture).toBeUndefined();
    });

    it('ligado → monta as linhas com nome, NFs da parada, hora e posição do momento da chamada', async () => {
        mockMe = meCom(true);
        mockCoords.mockResolvedValue({ latitude: -23.5, longitude: -46.6, accuracy: 8 });
        mockLines.mockReturnValue(['l1', 'l2']);
        const carimbada = { ...ASSET, uri: 'file://carimbada.jpg' };
        mockStampAsset.mockResolvedValue(carimbada);

        const api = montar('entrega');
        expect(api.enabled).toBe(true);

        const antes = Date.now();
        const resultado = await api.processCapture!(ASSET);
        const depois = Date.now();

        expect(mockCoords).toHaveBeenCalledTimes(1);
        expect(mockLines).toHaveBeenCalledWith({
            capturedAt: expect.any(Date),
            coords: { latitude: -23.5, longitude: -46.6, accuracy: 8 },
            driverName: 'João Silva',
            notasFiscais: ['123', null, '456'],
        });
        const { capturedAt } = mockLines.mock.calls[0][0] as { capturedAt: Date };
        expect(capturedAt.getTime()).toBeGreaterThanOrEqual(antes);
        expect(capturedAt.getTime()).toBeLessThanOrEqual(depois);
        expect(mockStampAsset).toHaveBeenCalledWith(ASSET, ['l1', 'l2'], { serviceId: 'pedido-a' });
        expect(resultado).toBe(carimbada);
    });

    // Medido no dev em 03/12: o pedido tinha só `notaFiscal` e a linha DOC não saiu,
    // porque o carimbo lia `invoicing` (Faturamento, outro campo do painel).
    it('a NF vem de notaFiscal; o Faturamento (invoicing) não entra no carimbo', async () => {
        mockMe = meCom(true);
        mockCoords.mockResolvedValue(null);
        mockLines.mockReturnValue(['l1']);
        mockStampAsset.mockResolvedValue(ASSET);
        let api!: ReturnType<typeof useStampedCapture>;
        const pedidos = [{ id: 'x', notaFiscal: '4512', invoicing: 'FAT-9' }] as unknown as ServiceResponse[];
        function Probe() {
            api = useStampedCapture('entrega', pedidos, 'x');
            return null;
        }
        act(() => {
            TestRenderer.create(<Probe />);
        });

        await api.processCapture!(ASSET);

        expect(mockLines).toHaveBeenCalledWith(expect.objectContaining({ notasFiscais: ['4512'] }));
    });

    it('montagem do texto lança → devolve a foto original e o log identifica o pedido', async () => {
        mockMe = meCom(true);
        mockCoords.mockResolvedValue(null);
        const erro = new Error('texto');
        mockLines.mockImplementation(() => {
            throw erro;
        });
        const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
        try {
            const resultado = await montar('entrega').processCapture!(ASSET);
            expect(resultado).toBe(ASSET);
            expect(spy).toHaveBeenCalledWith('[carimbo] falha ao desenhar', { serviceId: 'pedido-a' }, erro);
        } finally {
            spy.mockRestore();
            mockLines.mockReset();
        }
    });

    it('perfil sem nome → driverName null (a faixa diz "não identificado")', async () => {
        mockMe = { ...meCom(true), firstName: undefined, lastName: undefined };
        mockCoords.mockResolvedValue(null);
        mockLines.mockReturnValue(['l1']);
        mockStampAsset.mockResolvedValue(ASSET);

        await montar('entrega').processCapture!(ASSET);

        expect(mockLines).toHaveBeenCalledWith(expect.objectContaining({ driverName: null, coords: null }));
    });
});

describe('stampFlowFor', () => {
    it.each([
        [ServiceType.DELIVERY, undefined, 'entrega'],
        [ServiceType.PICKUP, undefined, 'coleta'],
        [ServiceType.SERVICE, undefined, 'servico'],
        [ServiceType.TRANSFER, 'pickup', 'coleta'],
        [ServiceType.TRANSFER, 'delivery', 'entrega'],
        [ServiceType.TRANSFER, undefined, 'coleta'],
        [ServiceType.RETURN, undefined, 'servico'],
        [null, undefined, 'servico'],
    ] as const)('%s / perna %s → %s', (serviceType, leg, esperado) => {
        expect(stampFlowFor(serviceType, leg)).toBe(esperado);
    });
});
