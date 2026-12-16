/** Task 12: o banner aparece offline ou com fila não vazia e some online com a fila vazia. */
import React from 'react';

import { ThemeProvider } from '@shopify/restyle';
import TestRenderer, { act } from 'react-test-renderer';

import { theme } from '@/theme';

let mockOnline = true;
let mockItems: { id: string; status: 'PENDING' | 'FAILED' }[] = [];
jest.mock('@/services/network/useIsOnline', () => ({ useIsOnline: () => mockOnline }));
jest.mock('@/services/outbox/useOutboxSync', () => ({ useOutboxItems: () => mockItems }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { OfflineBanner } = require('../OfflineBanner');

function render() {
    let r!: TestRenderer.ReactTestRenderer;
    act(() => {
        r = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <OfflineBanner />
            </ThemeProvider>,
        );
    });
    return JSON.stringify(r.toJSON());
}

describe('OfflineBanner', () => {
    beforeEach(() => {
        mockOnline = true;
        mockItems = [];
    });

    it('offline com 3 ações na fila: "Sem internet — 3 ações aguardando envio"', () => {
        mockOnline = false;
        mockItems = [1, 2, 3].map((n) => ({ id: `a${n}`, status: 'PENDING' }));
        expect(render()).toContain('Sem internet — 3 ações aguardando envio');
    });

    it('offline com 1 ação usa o singular', () => {
        mockOnline = false;
        mockItems = [{ id: 'a1', status: 'PENDING' }];
        expect(render()).toContain('Sem internet — 1 ação aguardando envio');
    });

    it('offline com a fila vazia avisa só que está sem internet', () => {
        mockOnline = false;
        expect(render()).toContain('Sem internet');
    });

    it('online com fila não vazia: "Enviando N ações…"', () => {
        mockItems = [{ id: 'a1', status: 'PENDING' }, { id: 'a2', status: 'PENDING' }];
        expect(render()).toContain('Enviando 2 ações…');
    });

    it('online e fila vazia: some (nada na tela)', () => {
        expect(render()).toBe('null');
    });

    it('online e só ação com falha na fila: não conta como aguardando e some', () => {
        mockItems = [{ id: 'a1', status: 'FAILED' }];
        expect(render()).toBe('null');
    });
});
