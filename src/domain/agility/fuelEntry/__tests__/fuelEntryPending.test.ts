import type { OutboxItem } from '@/services/outbox';

import { toPendingFuelEntry } from '../fuelEntryPending';

jest.mock('@/services/outbox', () => ({ getOutboxStore: jest.fn(), deleteOutboxFiles: jest.fn() }));

function item(payload: unknown): OutboxItem {
    return { id: 'k', kind: 'FUEL_ENTRY', owner: 't:u', payload, files: [], status: 'PENDING', attempts: 0, lastError: null, createdAt: 1, firstFailedAt: null };
}

const SAVED = {
    payload: { fuelType: 'DIESEL', liters: 45.5, totalValue: 250, odometerKm: 1, fullTank: true, paidBy: 'COMPANY' },
    idempotencyKey: 'k',
    filledAt: '2026-12-14T10:00:00.000Z',
};

describe('toPendingFuelEntry', () => {
    it('lê o detalhe sem Object.hasOwn (o Hermes do RN 0.81 não tem)', () => {
        const objectWithHasOwn = Object as unknown as { hasOwn?: unknown };
        const original = objectWithHasOwn.hasOwn;
        delete objectWithHasOwn.hasOwn;
        try {
            expect(toPendingFuelEntry(item(SAVED)).detail).toEqual({
                fuelType: 'DIESEL',
                liters: 45.5,
                totalValue: 250,
                filledAt: SAVED.filledAt,
            });
        } finally {
            objectWithHasOwn.hasOwn = original;
        }
    });

    it('combustível fora da lista ou herdado do protótipo: sem detalhe', () => {
        expect(toPendingFuelEntry(item({ ...SAVED, payload: { ...SAVED.payload, fuelType: 'NUCLEAR' } })).detail).toBeNull();
        expect(toPendingFuelEntry(item({ ...SAVED, payload: { ...SAVED.payload, fuelType: 'toString' } })).detail).toBeNull();
    });
});
