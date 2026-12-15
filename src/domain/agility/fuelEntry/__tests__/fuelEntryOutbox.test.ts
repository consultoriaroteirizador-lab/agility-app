import { QueryClient } from '@tanstack/react-query';

import { KEY_FUEL_ENTRIES } from '@/domain/queryKeys';

import type { FuelEntrySendInput } from '../fuelEntryAPI';
import { enqueueFuelEntry, registerFuelEntryOutboxHandler } from '../fuelEntryOutbox';

const mockEnqueue = jest.fn();
const mockPersist = jest.fn();
const mockDeleteFiles = jest.fn();
const mockRegister = jest.fn();
const mockRequestDrain = jest.fn();
jest.mock('@/services/outbox', () => ({
    getOutboxStore: () => ({ enqueue: (...a: unknown[]) => mockEnqueue(...a) }),
    persistOutboxFiles: (...a: unknown[]) => mockPersist(...a),
    deleteOutboxFiles: (...a: unknown[]) => mockDeleteFiles(...a),
    registerOutboxHandler: (...a: unknown[]) => mockRegister(...a),
    requestOutboxDrain: () => mockRequestDrain(),
}));
const mockSend = jest.fn();
jest.mock('../fuelEntryAPI', () => ({ fuelEntryAPI: { send: (...a: unknown[]) => mockSend(...a) } }));

const INPUT: FuelEntrySendInput = {
    payload: { fuelType: 'DIESEL', liters: 45.5, totalValue: 250, odometerKm: 48210, fullTank: true, paidBy: 'COMPANY' },
    receiptUri: 'file://cache/nota.jpg',
    odometerUri: 'file://cache/odo.jpg',
    idempotencyKey: 'key-1',
    filledAt: '2026-12-14T10:00:00.000Z',
    coords: { latitude: -23.5, longitude: -46.7 },
};

beforeEach(() => {
    jest.clearAllMocks();
    mockPersist.mockResolvedValue(['file://doc/outbox/key-1/0.jpg', 'file://doc/outbox/key-1/1.jpg']);
    mockDeleteFiles.mockResolvedValue(undefined);
    mockEnqueue.mockResolvedValue(undefined);
});

describe('enqueueFuelEntry', () => {
    it('persiste as duas fotos e enfileira com id = chave de idempotência e o filledAt recebido', async () => {
        await enqueueFuelEntry(INPUT, 't:u');
        expect(mockPersist).toHaveBeenCalledWith('key-1', ['file://cache/nota.jpg', 'file://cache/odo.jpg']);
        expect(mockEnqueue).toHaveBeenCalledWith({
            id: 'key-1',
            kind: 'FUEL_ENTRY',
            owner: 't:u',
            files: ['file://doc/outbox/key-1/0.jpg', 'file://doc/outbox/key-1/1.jpg'],
            payload: { payload: INPUT.payload, idempotencyKey: 'key-1', filledAt: INPUT.filledAt, coords: INPUT.coords },
        });
    });

    it('enfileirado: pede uma drenagem, depois de guardar', async () => {
        mockEnqueue.mockImplementation(async () => {
            expect(mockRequestDrain).not.toHaveBeenCalled();
        });
        await enqueueFuelEntry(INPUT, 't:u');
        expect(mockRequestDrain).toHaveBeenCalledTimes(1);
    });

    it('falha ao persistir (ex.: a segunda cópia): rejeita, não enfileira e apaga a cópia que já saiu', async () => {
        mockPersist.mockRejectedValue(new Error('disco cheio'));
        await expect(enqueueFuelEntry(INPUT, 't:u')).rejects.toThrow('disco cheio');
        expect(mockEnqueue).not.toHaveBeenCalled();
        expect(mockRequestDrain).not.toHaveBeenCalled();
        expect(mockDeleteFiles).toHaveBeenCalledWith('key-1');
    });

    it('falha ao persistir e ao apagar: rejeita com o erro da cópia, não o da limpeza', async () => {
        mockPersist.mockRejectedValue(new Error('disco cheio'));
        mockDeleteFiles.mockRejectedValue(new Error('apagar'));
        await expect(enqueueFuelEntry(INPUT, 't:u')).rejects.toThrow('disco cheio');
    });

    it('falha ao enfileirar: rejeita e apaga as cópias', async () => {
        mockEnqueue.mockRejectedValue(new Error('sqlite'));
        await expect(enqueueFuelEntry(INPUT, 't:u')).rejects.toThrow('sqlite');
        expect(mockDeleteFiles).toHaveBeenCalledWith('key-1');
        expect(mockRequestDrain).not.toHaveBeenCalled();
    });
});

describe('registerFuelEntryOutboxHandler', () => {
    function handler(qc: QueryClient) {
        registerFuelEntryOutboxHandler(qc);
        expect(mockRegister).toHaveBeenCalledWith('FUEL_ENTRY', expect.any(Function), expect.any(Object));
        return mockRegister.mock.calls[0][1] as (item: unknown) => Promise<void>;
    }

    it('remonta o FuelEntrySendInput do item (fotos persistidas) e chama send', async () => {
        const qc = new QueryClient();
        const invalidate = jest.spyOn(qc, 'invalidateQueries').mockResolvedValue();
        mockSend.mockResolvedValue({ id: 'e1' });
        await handler(qc)({
            id: 'key-1', kind: 'FUEL_ENTRY', owner: 't:u', status: 'PENDING', attempts: 0, lastError: null, createdAt: 1,
            files: ['file://doc/outbox/key-1/0.jpg', 'file://doc/outbox/key-1/1.jpg'],
            payload: { payload: INPUT.payload, idempotencyKey: 'key-1', filledAt: INPUT.filledAt, coords: INPUT.coords },
        });
        expect(mockSend).toHaveBeenCalledWith({
            payload: INPUT.payload,
            receiptUri: 'file://doc/outbox/key-1/0.jpg',
            odometerUri: 'file://doc/outbox/key-1/1.jpg',
            idempotencyKey: 'key-1',
            filledAt: INPUT.filledAt,
            coords: INPUT.coords,
        });
        expect(invalidate).toHaveBeenCalledWith({ queryKey: [KEY_FUEL_ENTRIES] });
        qc.clear();
    });

    it('erro do send propaga (o dreno decide) e não invalida', async () => {
        const qc = new QueryClient();
        const invalidate = jest.spyOn(qc, 'invalidateQueries').mockResolvedValue();
        mockSend.mockRejectedValue({ error: { code: 'AU-000' } });
        await expect(
            handler(qc)({ id: 'k', files: ['a', 'b'], payload: { payload: INPUT.payload, idempotencyKey: 'k', filledAt: INPUT.filledAt } }),
        ).rejects.toEqual({ error: { code: 'AU-000' } });
        expect(invalidate).not.toHaveBeenCalled();
        qc.clear();
    });
});

describe('texto da recusa do abastecimento na fila', () => {
    function failureMessage() {
        registerFuelEntryOutboxHandler(new QueryClient());
        const options = mockRegister.mock.calls[0][2] as { failureMessage?: (e: unknown) => string } | undefined;
        expect(options?.failureMessage).toEqual(expect.any(Function));
        return options!.failureMessage!;
    }

    it('400 do DTO mostra a frase de cada campo, como o formulário', () => {
        expect(
            failureMessage()({
                response: { status: 400 },
                error: { message: 'Bad Request', code: 'BAD_REQUEST', validationErrors: [{ message: 'Litros: informe um valor maior que zero.' }] },
            }),
        ).toBe('Litros: informe um valor maior que zero.');
    });

    it('recusa com mensagem do back: a mensagem do back', () => {
        expect(failureMessage()({ response: { status: 422 }, error: { message: 'Você não tem veículo associado. Fale com a central.' } }))
            .toBe('Você não tem veículo associado. Fale com a central.');
    });
});
