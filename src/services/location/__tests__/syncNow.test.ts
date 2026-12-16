const mockSync = jest.fn()

jest.mock('react-native-background-geolocation', () => ({
    __esModule: true,
    default: { sync: (...args: unknown[]) => mockSync(...args) },
}));

import { syncNow } from '../backgroundLocationService';

describe('syncNow', () => {
    let error: jest.SpyInstance;
    let warn: jest.SpyInstance;

    beforeEach(() => {
        jest.clearAllMocks();
        error = jest.spyOn(console, 'error').mockImplementation(() => {});
        warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
        jest.spyOn(console, 'log').mockImplementation(() => {});
    });

    it('"HTTPService is busy" é normal: não loga error nem warn', async () => {
        mockSync.mockRejectedValue('HTTPService is busy');
        await expect(syncNow()).resolves.toBeUndefined();
        expect(error).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
    });

    it('falha de rede vira warn, não error', async () => {
        mockSync.mockRejectedValue(new Error('Network request failed'));
        await expect(syncNow()).resolves.toBeUndefined();
        expect(error).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledTimes(1);
    });
});
