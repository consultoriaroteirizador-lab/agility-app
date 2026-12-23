/**
 * O servidor falso precisa entregar ao app o mesmo que a rede entregaria, já passado pelos interceptors do
 * `apiConfig`. Se um destes quebrar, os testes da camada HTTP passam a mentir.
 */
import { apiAgility } from '@/api/apiConfig';

import { createFakeApi, fail, networkError, ok, setupFakeApi, timeout } from '../fakeApi';

const http = setupFakeApi();

async function capturarErro(p: Promise<unknown>): Promise<any> {
    try {
        await p;
    } catch (e) {
        return e;
    }
    throw new Error('a chamada deveria ter falhado');
}

describe('setupFakeApi', () => {
    it('registra método, path sem query, params, corpo desserializado e os segmentos :param', async () => {
        http.on('PATCH', '/services/:id/start-attendance', ok({ id: 'service-1' }));

        const { data } = await apiAgility.patch('/services/service-1/start-attendance?x=1', { pickupCode: '1234' }, { params: { a: 1 } });

        expect(data).toEqual({ success: true, result: { id: 'service-1' } });
        expect(http.calls).toHaveLength(1);
        expect(http.calls[0]).toEqual(
            expect.objectContaining({
                method: 'PATCH',
                path: '/services/service-1/start-attendance',
                params: { a: 1 },
                body: { pickupCode: '1234' },
                pathParams: { id: 'service-1' },
            }),
        );
        expect(http.lastCall('PATCH', '/services/:id/start-attendance')?.body).toEqual({ pickupCode: '1234' });
    });

    it('recusa do servidor chega como o envelope do baseResponseAdapter, com o status', async () => {
        http.on('POST', '/routings/:id/accept', fail(409, 'OFFER_NOT_AVAILABLE', 'Oferta tomada'));

        const erro = await capturarErro(apiAgility.post('/routings/o1/accept', {}));

        expect(erro).toEqual(
            expect.objectContaining({
                success: false,
                error: expect.objectContaining({ code: 'OFFER_NOT_AVAILABLE', message: 'Oferta tomada' }),
                response: { status: 409 },
            }),
        );
    });

    it('queda de rede vira o AU-000 do app, sem `timeout`', async () => {
        http.on('GET', '/drivers/:id', networkError());

        const erro = await capturarErro(apiAgility.get('/drivers/d1'));

        expect(erro.error.code).toBe('AU-000');
        expect(erro.error.timeout).toBeUndefined();
    });

    it('timeout vira AU-000 com `timeout: true` (o servidor pode ter gravado)', async () => {
        http.on('GET', '/drivers/:id', timeout());

        const erro = await capturarErro(apiAgility.get('/drivers/d1'));

        expect(erro.error).toEqual(expect.objectContaining({ code: 'AU-000', timeout: true }));
    });

    it('rota não registrada responde 404 FAKE_UNHANDLED e fica em `unhandled`', async () => {
        const erro = await capturarErro(apiAgility.get('/nada'));

        expect(erro.error.code).toBe('FAKE_UNHANDLED');
        expect(http.unhandled.map((c) => c.path)).toEqual(['/nada']);
    });

    it('`once` responde antes da permanente, na ordem', async () => {
        http.on('POST', '/x', ok('permanente')).once('POST', '/x', networkError()).once('POST', '/x', ok('segunda'));

        const primeira = await capturarErro(apiAgility.post('/x'));
        const segunda = await apiAgility.post('/x');
        const terceira = await apiAgility.post('/x');

        expect(primeira.error.code).toBe('AU-000');
        expect(segunda.data.result).toBe('segunda');
        expect(terceira.data.result).toBe('permanente');
    });

    it('o `skipAuth` do interceptor tira o Authorization só da chamada marcada', async () => {
        http.on('GET', '/publico', ok());
        http.on('GET', '/privado', ok());
        apiAgility.defaults.headers.common.Authorization = 'Bearer abc';
        try {
            await apiAgility.get('/publico', { skipAuth: true } as never);
            await apiAgility.get('/privado');
        } finally {
            delete apiAgility.defaults.headers.common.Authorization;
        }

        expect(http.lastCall('GET', '/publico')?.headers.Authorization).toBeUndefined();
        expect(http.lastCall('GET', '/privado')?.headers.Authorization).toBe('Bearer abc');
    });

    it('`handler` função recebe a chamada e decide a resposta', async () => {
        http.on('POST', '/eco', (req) => ok(req.body));

        const { data } = await apiAgility.post('/eco', { a: 1 });

        expect(data.result).toEqual({ a: 1 });
    });
});

describe('createFakeApi', () => {
    it('desinstalar devolve o adapter de antes', () => {
        const antes = apiAgility.defaults.adapter;
        const fake = createFakeApi();
        fake.install();
        expect(apiAgility.defaults.adapter).not.toBe(antes);
        fake.uninstall();
        expect(apiAgility.defaults.adapter).toBe(antes);
    });
});
