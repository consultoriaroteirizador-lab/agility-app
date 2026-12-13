import * as Location from 'expo-location';

import { getCurrentCoords } from '@/services/location/getCurrentCoords';

import { getStampCoords } from '../getStampCoords';

jest.mock('expo-location', () => ({
    getLastKnownPositionAsync: jest.fn(),
}));
jest.mock('@/services/location/getCurrentCoords', () => ({ getCurrentCoords: jest.fn() }));

const mockAtual = getCurrentCoords as jest.Mock;
const mockUltima = Location.getLastKnownPositionAsync as jest.Mock;

describe('getStampCoords', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('usa a posição atual quando disponível', async () => {
        mockAtual.mockResolvedValue({ latitude: 1, longitude: 2, accuracy: 5 });

        await expect(getStampCoords()).resolves.toEqual({ latitude: 1, longitude: 2, accuracy: 5 });
        expect(mockUltima).not.toHaveBeenCalled();
    });

    it('cai para a última conhecida (até 2 min) quando a atual falha', async () => {
        mockAtual.mockResolvedValue(undefined);
        mockUltima.mockResolvedValue({ coords: { latitude: 3, longitude: 4, accuracy: 12 } });

        await expect(getStampCoords()).resolves.toEqual({ latitude: 3, longitude: 4, accuracy: 12 });
        expect(mockUltima).toHaveBeenCalledWith({ maxAge: 120000 });
    });

    it('omite accuracy quando a plataforma não informa número', async () => {
        mockAtual.mockResolvedValue(undefined);
        mockUltima.mockResolvedValue({ coords: { latitude: 3, longitude: 4, accuracy: null } });

        await expect(getStampCoords()).resolves.toEqual({ latitude: 3, longitude: 4 });
    });

    it('devolve null quando não há posição nenhuma', async () => {
        mockAtual.mockResolvedValue(undefined);
        mockUltima.mockResolvedValue(null);

        await expect(getStampCoords()).resolves.toBeNull();
    });

    it('devolve null quando a última conhecida lança', async () => {
        mockAtual.mockResolvedValue(undefined);
        mockUltima.mockImplementation(() => Promise.reject(new Error('sem gps')));

        await expect(getStampCoords()).resolves.toBeNull();
    });
});
