/**
 * Servidor falso no nível HTTP: troca o ADAPTER do axios (`apiAgility.defaults.adapter`), a peça que faria a
 * chamada de rede. Tudo acima dele roda de verdade: hook do useCase, service, API, interceptors do `apiConfig`
 * (o `skipAuth`, a conversão de erro do `baseResponseAdapter`) e o React Query.
 *
 * Por que o adapter e não `jest.mock('axios')` ou do useCase: os interceptors ficam no caminho, então um teste que
 * passa aqui prova o contrato com o servidor (método, path, corpo) e não a chamada de uma função nossa.
 *
 * Uso típico, ver `test/README.md`:
 *
 *     const http = setupFakeApi();
 *     http.on('PATCH', '/services/:id/start-attendance', ok({ id: 'service-1' }));
 *     ...
 *     expect(http.lastCall('PATCH', '/services/:id/start-attendance')?.body).toEqual({ pickupCode: '1234' });
 */
import { AxiosError, type AxiosInstance, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios';

import { apiAgility } from '@/api/apiConfig';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/** Resposta do servidor falso. Sem `status`, 200. `networkError`/`timeout` simulam a chamada que não volta. */
export type FakeReply =
    | { status?: number; body?: unknown }
    | { networkError: true }
    | { timeout: true };

export interface RecordedRequest {
    method: HttpMethod;
    /** Path relativo ao `baseURL`, sem query string (ex.: `/services/service-1/start`). */
    path: string;
    /** `config.params` (query string), como o código mandou. */
    params: Record<string, unknown> | undefined;
    /** Corpo já desserializado do JSON que iria para a rede; `undefined` sem corpo. */
    body: unknown;
    headers: Record<string, unknown>;
    /** Valores dos segmentos `:nome` da rota que casou. */
    pathParams: Record<string, string>;
}

type Handler = FakeReply | ((req: RecordedRequest) => FakeReply | Promise<FakeReply>);

interface Route {
    method: HttpMethod;
    pattern: string;
    matcher: (path: string) => Record<string, string> | null;
    handler: Handler;
    /** Respostas de uso único, consumidas antes do `handler` permanente. */
    once: Handler[];
}

/** Envelope de sucesso do agility-services: `{ success: true, result }`. */
export const ok = (result?: unknown, status = 200): FakeReply => ({ status, body: { success: true, result } });

/** Envelope de recusa do agility-services: `{ success: false, error: { code, message } }`. */
export const fail = (status: number, code: string, message: string, extra?: Record<string, unknown>): FakeReply => ({
    status,
    body: { success: false, error: { code, message, ...extra } },
});

/** A chamada não chegou ao servidor (sem sinal, DNS): o axios rejeita sem `response`. */
export const networkError = (): FakeReply => ({ networkError: true });

/** Estourou o timeout do axios: sem `response`, `code: 'ECONNABORTED'`. O servidor pode ter gravado. */
export const timeout = (): FakeReply => ({ timeout: true });

function compile(pattern: string): Route['matcher'] {
    const parts = pattern.split('/');
    return (path) => {
        const segs = path.split('/');
        if (segs.length !== parts.length) return null;
        const params: Record<string, string> = {};
        for (let i = 0; i < parts.length; i++) {
            if (parts[i].startsWith(':')) params[parts[i].slice(1)] = decodeURIComponent(segs[i]);
            else if (parts[i] !== segs[i]) return null;
        }
        return params;
    };
}

function relativePath(config: InternalAxiosRequestConfig): string {
    let url = config.url ?? '';
    const base = config.baseURL ?? '';
    if (base && url.startsWith(base)) url = url.slice(base.length);
    url = url.replace(/^https?:\/\/[^/]+/, '');
    const q = url.indexOf('?');
    if (q >= 0) url = url.slice(0, q);
    return url.startsWith('/') ? url : `/${url}`;
}

function parseBody(data: unknown): unknown {
    if (typeof data !== 'string') return data;
    try {
        return JSON.parse(data);
    } catch {
        return data;
    }
}

function plainHeaders(config: InternalAxiosRequestConfig): Record<string, unknown> {
    const h = config.headers as unknown as { toJSON?: () => Record<string, unknown> } | undefined;
    return typeof h?.toJSON === 'function' ? h.toJSON() : { ...(config.headers as object) };
}

export interface FakeApi {
    /** Registra (ou troca) a resposta permanente de `método + path`. Path aceita `:param`. */
    on(method: HttpMethod, pattern: string, handler: Handler): FakeApi;
    /** Enfileira uma resposta de uso único, devolvida antes da permanente (ex.: cai por rede na 1ª, grava na 2ª). */
    once(method: HttpMethod, pattern: string, handler: Handler): FakeApi;
    /** Todas as chamadas, na ordem em que saíram. */
    readonly calls: readonly RecordedRequest[];
    /** Chamadas que nenhuma rota atendeu (responderam 404 `FAKE_UNHANDLED`). */
    readonly unhandled: readonly RecordedRequest[];
    /** Chamadas a `método + path`, onde `path` é o mesmo padrão usado no `on`. */
    callsTo(method: HttpMethod, pattern: string): RecordedRequest[];
    lastCall(method: HttpMethod, pattern: string): RecordedRequest | undefined;
    install(): void;
    uninstall(): void;
    /** Esquece rotas e chamadas. */
    reset(): void;
}

/**
 * Cria o servidor falso sem registrar hooks do jest. Prefira {@link setupFakeApi}, que instala e desinstala
 * sozinho em cada teste.
 */
export function createFakeApi(api: AxiosInstance = apiAgility): FakeApi {
    let routes: Route[] = [];
    const calls: RecordedRequest[] = [];
    const unhandled: RecordedRequest[] = [];
    let previousAdapter: unknown;
    let installed = false;

    const findRoute = (method: HttpMethod, path: string) => {
        // A última registrada ganha: um `on` dentro do teste sobrepõe o do `beforeEach`.
        for (let i = routes.length - 1; i >= 0; i--) {
            const r = routes[i];
            if (r.method !== method) continue;
            const params = r.matcher(path);
            if (params) return { route: r, params };
        }
        return null;
    };

    const adapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
        const method = (config.method ?? 'get').toUpperCase() as HttpMethod;
        const path = relativePath(config);
        const req: RecordedRequest = {
            method,
            path,
            params: config.params,
            body: parseBody(config.data),
            headers: plainHeaders(config),
            pathParams: {},
        };
        calls.push(req);

        const found = findRoute(method, path);
        let reply: FakeReply;
        if (!found) {
            unhandled.push(req);
            reply = fail(404, 'FAKE_UNHANDLED', `fakeApi: nenhuma rota para ${method} ${path}`);
        } else {
            req.pathParams = found.params;
            const handler = found.route.once.shift() ?? found.route.handler;
            reply = typeof handler === 'function' ? await handler(req) : handler;
        }

        if ('networkError' in reply) throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config, {});
        if ('timeout' in reply) {
            throw new AxiosError(`timeout of ${config.timeout}ms exceeded`, AxiosError.ECONNABORTED, config, {});
        }

        const status = reply.status ?? 200;
        const response: AxiosResponse = { data: reply.body, status, statusText: String(status), headers: {}, config, request: {} };
        // O adapter customizado responde por conta própria: replica o `settle` do axios (2xx resolve, resto rejeita).
        if (status >= 200 && status < 300) return response;
        throw new AxiosError(
            `Request failed with status code ${status}`,
            status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
            config,
            {},
            response,
        );
    };

    const addRoute = (method: HttpMethod, pattern: string) => {
        let route = routes.find((r) => r.method === method && r.pattern === pattern);
        if (!route) {
            route = { method, pattern, matcher: compile(pattern), handler: fail(404, 'FAKE_UNHANDLED', `fakeApi: só respostas de uso único para ${method} ${pattern}`), once: [] };
            routes.push(route);
        }
        return route;
    };

    const fake: FakeApi = {
        on(method, pattern, handler) {
            const route = addRoute(method, pattern);
            route.handler = handler;
            // Reordena para o fim: a última registrada ganha quando dois padrões casam o mesmo path.
            routes = [...routes.filter((r) => r !== route), route];
            return fake;
        },
        once(method, pattern, handler) {
            addRoute(method, pattern).once.push(handler);
            return fake;
        },
        get calls() {
            return calls;
        },
        get unhandled() {
            return unhandled;
        },
        callsTo(method, pattern) {
            const match = compile(pattern);
            return calls.filter((c) => c.method === method && match(c.path) !== null);
        },
        lastCall(method, pattern) {
            const list = fake.callsTo(method, pattern);
            return list[list.length - 1];
        },
        install() {
            if (installed) return;
            previousAdapter = api.defaults.adapter;
            api.defaults.adapter = adapter;
            installed = true;
        },
        uninstall() {
            if (!installed) return;
            api.defaults.adapter = previousAdapter as AxiosInstance['defaults']['adapter'];
            installed = false;
        },
        reset() {
            routes = [];
            calls.length = 0;
            unhandled.length = 0;
        },
    };
    return fake;
}

/**
 * Instala o servidor falso no `apiAgility` antes de cada teste e o remove depois, zerando rotas e chamadas.
 * Chame no topo do arquivo ou do `describe`; registre as rotas no `beforeEach` ou no próprio teste.
 */
export function setupFakeApi(api: AxiosInstance = apiAgility): FakeApi {
    const fake = createFakeApi(api);
    beforeEach(() => {
        fake.reset();
        fake.install();
    });
    afterEach(() => fake.uninstall());
    return fake;
}
