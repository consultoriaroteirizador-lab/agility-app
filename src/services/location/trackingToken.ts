import axios from 'axios';

import { apiAgility } from '@/api/apiConfig';
import { urls } from '@/config/urls';
import { StorageSecurity } from '@/services/storage/implementation/StorageSecurity';

/**
 * Token só de rastreamento (`trk_…`). O SDK de GPS guarda a config em disco e manda as posições sozinho, inclusive
 * com o app fechado. Com ele, o que fica gravado no SDK só autoriza `POST /tracking/location(s)`, e não mais o JWT e
 * o refresh token offline da conta (que valia a conta inteira por até 30 dias sem uso).
 *
 * Back: `POST /tracking/token` (com o JWT do motorista) emite, validade de 7 dias, e revoga os anteriores do
 * motorista com mais de 10 min; `DELETE /tracking/token` revoga todos.
 */
export interface TrackingToken {
    token: string;
    /** ISO. */
    expiresAt: string;
}

/** A conta dona do token: o guardado de uma conta nunca vai para o SDK de outra. */
export interface TrackingTokenOwner {
    tenantId: string;
    driverId: string;
}

interface StoredTrackingToken extends TrackingToken {
    owner: string;
}

export const TRACKING_TOKEN_KEY = 'TrackingToken';
/** Ao voltar ao primeiro plano, pede outro quando faltar menos que isto. */
export const RENOVAR_ANTES_MS = 2 * 24 * 60 * 60 * 1000;
/** O pedido vem antes de ligar o SDK: sem resposta neste prazo, segue com o guardado ou com o JWT. */
export const TETO_DO_PEDIDO_MS = 10_000;
const TETO_DO_DELETE_MS = 10_000;

const ownerKey = (owner: TrackingTokenOwner) => `${owner.tenantId}:${owner.driverId}`;
const restanteMs = (t: TrackingToken) => Date.parse(t.expiresAt) - Date.now();

function valido(t: unknown): t is TrackingToken {
    const v = t as Partial<TrackingToken> | null;
    return typeof v?.token === 'string' && v.token.startsWith('trk_') && typeof v.expiresAt === 'string' && !Number.isNaN(Date.parse(v.expiresAt));
}

/** O guardado desta conta, ainda dentro da validade. Cofre ilegível conta como sem guardado. */
async function lerGuardado(owner: TrackingTokenOwner): Promise<TrackingToken | null> {
    try {
        const s = await StorageSecurity.getItem<StoredTrackingToken>(TRACKING_TOKEN_KEY);
        if (!s || s.owner !== ownerKey(owner) || !valido(s) || restanteMs(s) <= 0) return null;
        return { token: s.token, expiresAt: s.expiresAt };
    } catch {
        return null;
    }
}

async function apagarGuardado(): Promise<void> {
    await StorageSecurity.removeItem(TRACKING_TOKEN_KEY).catch(() => undefined);
}

function statusDoErro(error: unknown): number | undefined {
    return (error as { response?: { status?: number } } | null)?.response?.status;
}

function comTeto<T>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('tracking token: sem resposta no teto')), ms);
        promise.then(
            (v) => {
                clearTimeout(timer);
                resolve(v);
            },
            (e) => {
                clearTimeout(timer);
                reject(e);
            },
        );
    });
}

async function pedirAoBack(): Promise<TrackingToken> {
    const { data } = await apiAgility.post('/tracking/token');
    const corpo = (data as { result?: unknown })?.result ?? data;
    if (!valido(corpo)) throw new Error('tracking token: resposta sem trk_ ou sem validade');
    return { token: corpo.token, expiresAt: corpo.expiresAt };
}

/**
 * O token para o SDK, ou `null` para o SDK seguir com o JWT de antes.
 *
 * - `forcar` (início do rastreamento): sempre pede um novo. Sem ele (volta ao primeiro plano), usa o guardado da
 *   conta enquanto faltarem 2 dias ou mais.
 * - 404: a rota ainda não está publicada (o app saiu antes do back). Apaga o guardado e devolve `null`.
 * - Outro erro (5xx, sem rede, sem resposta no teto): o guardado ainda válido, senão o `emUso` (o que o SDK já usa
 *   nesta execução, caso o cofre não tenha gravado) ainda válido, senão `null`. Nunca rejeita: o rastreamento não
 *   pode cair por causa disto.
 */
export async function obterTokenDeRastreamento(
    owner: TrackingTokenOwner,
    { forcar, tetoMs = TETO_DO_PEDIDO_MS, emUso }: { forcar: boolean; tetoMs?: number; emUso?: TrackingToken | null },
): Promise<TrackingToken | null> {
    const guardado = (await lerGuardado(owner)) ?? (emUso && valido(emUso) && restanteMs(emUso) > 0 ? emUso : null);
    if (!forcar && guardado && restanteMs(guardado) >= RENOVAR_ANTES_MS) return guardado;
    try {
        const novo = await comTeto(pedirAoBack(), tetoMs);
        const s: StoredTrackingToken = { ...novo, owner: ownerKey(owner) };
        // Sem gravar, o token novo ainda vale nesta execução.
        await StorageSecurity.setItem(TRACKING_TOKEN_KEY, s).catch(() => undefined);
        return novo;
    } catch (error) {
        if (statusDoErro(error) === 404) {
            await apagarGuardado();
            return null;
        }
        console.warn('[TrackingToken] Não foi possível pedir o token de rastreamento; seguindo com o guardado ou o JWT');
        return guardado;
    }
}

/**
 * Logout: revoga no back (melhor esforço) e apaga o guardado. O DELETE sai sem os interceptors do `apiAgility`: com a
 * sessão já vencida, um 401 dispararia o refresh, que falha e chama o logout de novo. Nunca rejeita.
 */
export async function revogarTokenDeRastreamento(sessao: { accessToken?: string; tenantId?: string } | null): Promise<void> {
    if (sessao?.accessToken && sessao.tenantId) {
        void axios
            .delete(`${urls.agilityApi}/tracking/token`, {
                headers: { Authorization: `Bearer ${sessao.accessToken}`, 'x-tenant-id': sessao.tenantId },
                timeout: TETO_DO_DELETE_MS,
            })
            .catch(() => undefined);
    }
    await apagarGuardado();
}
