import { shouldTrack, resolveDisplayedAvailability, trackingInputsSettled } from '../trackingGate';

describe('trackingInputsSettled', () => {
    const pronto = { isRestoring: false, routingsLoading: false, driverLoading: false };

    // Na abertura o SDK ficava pronto antes da resposta do motorista: "disponível" valia false por um instante,
    // o rastreamento era parado ("Sem rota e indisponível") e religado logo depois.
    it.each([
        ['restaurando o cache do aparelho', { isRestoring: true }],
        ['lista de rotas carregando', { routingsLoading: true }],
        ['motorista carregando', { driverLoading: true }],
    ])('espera enquanto %s', (_, parcial) => {
        expect(trackingInputsSettled({ ...pronto, ...parcial })).toBe(false);
    });

    it('decide quando nada está carregando (inclusive sem rede: busca pausada não conta como carregando)', () => {
        expect(trackingInputsSettled(pronto)).toBe(true);
    });
});

describe('shouldTrack', () => {
    it('liga se em rota OU disponível; desliga só quando ambos falsos', () => {
        expect(shouldTrack(false, false)).toBe(false);
        expect(shouldTrack(true, false)).toBe(true);
        expect(shouldTrack(false, true)).toBe(true);
        expect(shouldTrack(true, true)).toBe(true);
    });
});

describe('resolveDisplayedAvailability', () => {
    it('mostra o valor pendente (otimista) enquanto há toggle em voo', () => {
        expect(resolveDisplayedAvailability(false, true)).toBe(true);
        expect(resolveDisplayedAvailability(true, false)).toBe(false);
    });
    it('mostra o valor do servidor quando não há pendência', () => {
        expect(resolveDisplayedAvailability(true, null)).toBe(true);
        expect(resolveDisplayedAvailability(false, null)).toBe(false);
    });
});
