/**
 * O cache gravado da rota só é apagado no logout explícito ou quando o dono muda. Abrir o app com a sessão salva
 * (credenciais null → as mesmas de antes) não é login: apagar ali levava a rota que o motorista precisa sem rede.
 */
import React from 'react';

import storage from 'expo-sqlite/kv-store';
import TestRenderer, { act } from 'react-test-renderer';

import { QUERY_CACHE_OWNER_KEY, QUERY_CACHE_STORAGE_KEY } from '../queryPersister';
import { usePersistedCacheLifecycle } from '../usePersistedCacheLifecycle';

jest.mock('expo-sqlite/kv-store', () => {
    const mem = new Map<string, string>();
    return {
        __esModule: true,
        default: {
            __mem: mem,
            getItem: jest.fn(async (k: string) => mem.get(k) ?? null),
            setItem: jest.fn(async (k: string, v: string) => {
                mem.set(k, v);
            }),
            removeItem: jest.fn(async (k: string) => {
                mem.delete(k);
            }),
        },
    };
});
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '9.9.9' } } }));

const mem = (storage as unknown as { __mem: Map<string, string> }).__mem;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function Probe({ hasSession, owner }: { hasSession: boolean; owner: string | null }) {
    usePersistedCacheLifecycle(hasSession, owner);
    return null;
}

async function montar(hasSession: boolean, owner: string | null) {
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(<Probe hasSession={hasSession} owner={owner} />);
        await flush();
    });
    const update = async (next: { hasSession: boolean; owner: string | null }) => {
        await act(async () => {
            tree.update(<Probe hasSession={next.hasSession} owner={next.owner} />);
            await flush();
        });
    };
    return { tree, update };
}

beforeEach(() => {
    mem.clear();
    mem.set(QUERY_CACHE_STORAGE_KEY, '{"rota":"gravada"}');
});

describe('usePersistedCacheLifecycle', () => {
    it('boot com a sessão salva (null → o mesmo dono): o cache gravado fica', async () => {
        mem.set(QUERY_CACHE_OWNER_KEY, 't1:u1');
        const { tree, update } = await montar(false, null);
        await update({ hasSession: true, owner: 't1:u1' });

        expect(mem.get(QUERY_CACHE_STORAGE_KEY)).toBe('{"rota":"gravada"}');
        expect(mem.get(QUERY_CACHE_OWNER_KEY)).toBe('t1:u1');
        act(() => tree.unmount());
    });

    it('boot sem dono anterior gravado: não apaga e passa a lembrar o dono', async () => {
        const { tree, update } = await montar(false, null);
        await update({ hasSession: true, owner: 't1:u1' });

        expect(mem.get(QUERY_CACHE_STORAGE_KEY)).toBe('{"rota":"gravada"}');
        expect(mem.get(QUERY_CACHE_OWNER_KEY)).toBe('t1:u1');
        act(() => tree.unmount());
    });

    it('outro dono entra: apaga o cache do anterior e lembra o novo', async () => {
        mem.set(QUERY_CACHE_OWNER_KEY, 't1:u1');
        const { tree, update } = await montar(false, null);
        await update({ hasSession: true, owner: 't1:u2' });

        expect(mem.has(QUERY_CACHE_STORAGE_KEY)).toBe(false);
        expect(mem.get(QUERY_CACHE_OWNER_KEY)).toBe('t1:u2');
        act(() => tree.unmount());
    });

    it('logout explícito (sessão → nenhuma): apaga o cache gravado', async () => {
        mem.set(QUERY_CACHE_OWNER_KEY, 't1:u1');
        const { tree, update } = await montar(true, 't1:u1');
        expect(mem.get(QUERY_CACHE_STORAGE_KEY)).toBe('{"rota":"gravada"}');

        await update({ hasSession: false, owner: null });

        expect(mem.has(QUERY_CACHE_STORAGE_KEY)).toBe(false);
        expect(mem.has(QUERY_CACHE_OWNER_KEY)).toBe(false);
        act(() => tree.unmount());
    });

    it('app aberto sem sessão (nunca teve): não apaga nada', async () => {
        mem.set(QUERY_CACHE_OWNER_KEY, 't1:u1');
        const { tree, update } = await montar(false, null);
        await update({ hasSession: false, owner: null });

        expect(mem.get(QUERY_CACHE_STORAGE_KEY)).toBe('{"rota":"gravada"}');
        act(() => tree.unmount());
    });
});
