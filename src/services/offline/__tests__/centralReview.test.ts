/** Fix 12.1: a revisão da central (message do service_updated) fica guardada como aviso para o motorista. */
import { recordCentralReview } from '../centralReview';

const mockAdd = jest.fn();
jest.mock('../syncNoticesStorage', () => ({ addSyncNotice: (...a: unknown[]) => mockAdd(...a) }));

describe('recordCentralReview', () => {
    beforeEach(() => mockAdd.mockClear());

    it('com message: grava o aviso (RESOLVED, com a frase) e avisa que havia mensagem', async () => {
        const had = await recordCentralReview('t:u', { id: 's1', routingId: 'r1', message: 'A central revisou a parada P-1: mantida.' });
        expect(had).toBe(true);
        expect(mockAdd).toHaveBeenCalledWith('t:u', expect.objectContaining({
            kind: 'RESOLVED', serviceId: 's1', routingId: 'r1', message: 'A central revisou a parada P-1: mantida.',
            id: expect.stringMatching(/^s1:REVIEW:/),
        }));
    });

    it('sem message: não grava nada', async () => {
        expect(await recordCentralReview('t:u', { id: 's1', routingId: 'r1' })).toBe(false);
        expect(mockAdd).not.toHaveBeenCalled();
    });

    it('sem dono ou sem rota: não grava, mas ainda há mensagem para o toast', async () => {
        expect(await recordCentralReview(null, { id: 's1', routingId: 'r1', message: 'x' })).toBe(true);
        expect(await recordCentralReview('t:u', { id: 's1', message: 'x' })).toBe(true);
        expect(mockAdd).not.toHaveBeenCalled();
    });
});
