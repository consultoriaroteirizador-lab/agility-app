/**
 * Render com os providers reais que o código de tela precisa (hoje, só o React Query) e limpeza automática.
 *
 * Por que a limpeza é automática: no jest deste app, QueryClient esquecido segura o processo (timer de gc, polling
 * de `refetchInterval`) e uma query em erro gruda até alguém invalidar — vazando de um teste para o outro. Todo
 * client criado aqui e toda árvore montada aqui são desfeitos no `afterEach`, e o `onlineManager` volta a online.
 */
import React, { type ReactElement, type ReactNode } from 'react';

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

const clients = new Set<QueryClient>();
const trees = new Set<TestRenderer.ReactTestRenderer>();

/**
 * QueryClient de teste, com os padrões do app (`src/app/_layout.tsx`, copiados porque lá são inline) e duas
 * diferenças:
 * - `retry: false` nas queries, em vez do `tentarDeNovoSeCaiuARede`: a nova tentativa espera 1 s, 2 s, 4 s de
 *   relógio. Hook que declara `retry` próprio continua com o dele.
 * - `gcTime: Infinity`, que não agenda timer de coleta: o cache some no `clear()` do `afterEach`, não por relógio.
 *
 * Mutations como no app: `retry: false` e `networkMode: 'always'` (sem rede falham na hora, e o erro é o que
 * manda a ação para a fila offline).
 */
export function createTestQueryClient(): QueryClient {
    const client = new QueryClient({
        defaultOptions: {
            queries: { retry: false, gcTime: Infinity, staleTime: 1000 * 60 * 5, refetchOnWindowFocus: false },
            mutations: { retry: false, networkMode: 'always' },
        },
    });
    clients.add(client);
    return client;
}

export function TestProviders({ client, children }: { client: QueryClient; children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

export interface RenderResult {
    tree: TestRenderer.ReactTestRenderer;
    queryClient: QueryClient;
    /** Texto renderizado inteiro, para `toContain` sem depender da estrutura. */
    text(): string;
    rerender(ui: ReactElement): void;
    unmount(): void;
}

/**
 * Monta `ui` dentro dos providers e espera os efeitos e as promessas já resolvidas (a 1ª resposta do servidor
 * falso inclusive). Passe `queryClient` para semear o cache antes de montar.
 */
export async function renderWithProviders(
    ui: ReactElement,
    { queryClient = createTestQueryClient() }: { queryClient?: QueryClient } = {},
): Promise<RenderResult> {
    clients.add(queryClient);
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(<TestProviders client={queryClient}>{ui}</TestProviders>);
    });
    trees.add(tree);
    return {
        tree,
        queryClient,
        text: () => JSON.stringify(tree.toJSON()),
        rerender: (next) => act(() => tree.update(<TestProviders client={queryClient}>{next}</TestProviders>)),
        unmount: () => {
            if (!trees.delete(tree)) return;
            act(() => tree.unmount());
        },
    };
}

/** Deixa as promessas pendentes (resposta do servidor falso, `onSuccess`, invalidações) terminarem. */
export async function flush(times = 3): Promise<void> {
    for (let i = 0; i < times; i++) {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }
}

afterEach(() => {
    for (const tree of trees) act(() => tree.unmount());
    trees.clear();
    for (const client of clients) client.clear();
    clients.clear();
    onlineManager.setOnline(true);
});
