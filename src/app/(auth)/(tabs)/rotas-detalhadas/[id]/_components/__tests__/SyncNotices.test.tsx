/** Task 12: avisos de conflito, de código divergente, de resolução e ação com falha, na tela da rota. */
import React from 'react';

import { ThemeProvider } from '@shopify/restyle';
import TestRenderer, { act } from 'react-test-renderer';

import type { SyncNotice } from '@/services/offline/syncNoticesStorage';
import { theme } from '@/theme';


let mockNotices: SyncNotice[] = [];
const mockDismiss = jest.fn();
let mockFailed: unknown[] = [];
jest.mock('@/services/offline/useSyncNotices', () => ({
    useSyncNotices: () => ({ notices: mockNotices, dismiss: mockDismiss }),
}));
const mockDiscard = jest.fn().mockResolvedValue(undefined);
jest.mock('@/domain/agility/fuelEntry/fuelEntryPending', () => ({ discardPendingFuelEntry: (...a: unknown[]) => mockDiscard(...a) }));
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: jest.fn() }) }));
jest.mock('@/services/outbox/useOutboxSync', () => ({ useOutboxItems: () => mockFailed }));
jest.mock('react-native-webview', () => ({ WebView: () => null }));
jest.mock('react-native-background-geolocation', () => ({ __esModule: true, default: { ready: jest.fn(), onLocation: jest.fn(), removeListeners: jest.fn() } }));
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
jest.mock('@/components/Icon/LocalIcon', () => ({ LocalIcon: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialIcons: () => null }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { SyncNotices } = require('../SyncNotices');

function render() {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
        r = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <SyncNotices routingId="r1" />
            </ThemeProvider>,
        );
    });
    return r;
}

const base = { serviceId: 's1', routingId: 'r1', createdAt: 1 };

describe('SyncNotices', () => {
    beforeEach(() => {
        mockNotices = [];
        mockFailed = [];
        mockDismiss.mockClear();
        mockDiscard.mockClear();
    });

    it('sem avisos nem falhas não renderiza nada', () => {
        expect(JSON.stringify(render().toJSON())).toBe('null');
    });

    it('conflito: "A central vai revisar a parada P-9."', () => {
        mockNotices = [{ ...base, id: 'a:CONFLICT', kind: 'CONFLICT', stopCode: 'P-9' }];
        expect(JSON.stringify(render().toJSON())).toContain('A central vai revisar a parada P-9.');
    });

    it('código divergente: texto do contrato', () => {
        mockNotices = [{ ...base, id: 'a:CODE_MISMATCH', kind: 'CODE_MISMATCH', stopCode: 'P-9' }];
        expect(JSON.stringify(render().toJSON())).toContain('O código informado na parada P-9 não confere. A central foi avisada.');
    });

    it('resolvido: "A central revisou a parada P-9."', () => {
        mockNotices = [{ ...base, id: 'a:RESOLVED', kind: 'RESOLVED', stopCode: 'P-9', resolution: 'KEEP_OPERATOR' }];
        expect(JSON.stringify(render().toJSON())).toContain('A central revisou a parada P-9.');
    });

    it('dispensar chama dismiss com o id do aviso', () => {
        mockNotices = [{ ...base, id: 'a:CONFLICT', kind: 'CONFLICT', stopCode: 'P-9' }];
        const r = render();
        act(() => r.root.findByProps({ testID: 'dispensar-a:CONFLICT' }).props.onPress());
        expect(mockDismiss).toHaveBeenCalledWith('a:CONFLICT');
    });

    it('ação com falha da rota: "Não enviado: <mensagem>"; de outra rota não aparece', () => {
        mockFailed = [
            { id: 'f1', kind: 'SERVICE_START', status: 'FAILED', lastError: 'Parada já concluída', payload: { routingId: 'r1' } },
            { id: 'f2', kind: 'SERVICE_START', status: 'FAILED', lastError: 'Outra rota', payload: { routingId: 'r2' } },
            { id: 'p1', kind: 'SERVICE_START', status: 'PENDING', lastError: null, payload: { routingId: 'r1' } },
        ];
        const json = JSON.stringify(render().toJSON());
        expect(json).toContain('Não enviado: Parada já concluída');
        expect(json).not.toContain('Outra rota');
    });

    it("aviso com message da central mostra a frase dela", () => {
        mockNotices = [{ ...base, id: "s1:REVIEW:1", kind: "RESOLVED", message: "A central revisou a parada P-1: mantida." }];
        expect(JSON.stringify(render().toJSON())).toContain("A central revisou a parada P-1: mantida.");
    });

    it("Descartar tira a ação com falha da fila e a linha some", async () => {
        mockFailed = [{ id: "f1", kind: "SERVICE_START", status: "FAILED", lastError: "Recusada", payload: { routingId: "r1" } }];
        const r = render();
        await act(async () => {
            r.root.findByProps({ testID: "descartar-f1" }).props.onPress();
            r.root.findByProps({ testID: "descartar-f1" }).props.onPress();
        });
        expect(mockDiscard).toHaveBeenCalledTimes(1);
        expect(mockDiscard).toHaveBeenCalledWith("f1");
        mockFailed = [];
        act(() => r.update(<ThemeProvider theme={theme}><SyncNotices routingId="r1" /></ThemeProvider>));
        expect(JSON.stringify(r.toJSON())).toBe("null");
    });
});
