import { OFERTA_INDISPONIVEL, SEM_TRANSMITIR, desfechoDoAceite } from '../acceptOfferError';

const erro = (code?: string, message?: string) => ({ success: false, error: { code, message } });

describe('desfechoDoAceite (item 7, M2 do QA)', () => {
  it('OFFER_NOT_AVAILABLE: mensagem amigável pelo código, não pelo texto do back, e a oferta saiu do ar', () => {
    expect(desfechoDoAceite(erro('OFFER_NOT_AVAILABLE', 'qualquer texto técnico'))).toEqual({
      mensagem: OFERTA_INDISPONIVEL,
      ofertaFora: true,
    });
  });

  it('outro erro com mensagem do back: mostra a mensagem e não trata como oferta fora do ar', () => {
    expect(desfechoDoAceite(erro('ROUTING_DISTANCE', 'Você está longe demais'))).toEqual({
      mensagem: 'Você está longe demais',
      ofertaFora: false,
    });
  });

  it('DRIVER_NOT_TRANSMITTING: orienta pelo código e a oferta continua no ar', () => {
    expect(desfechoDoAceite(erro('DRIVER_NOT_TRANSMITTING', 'texto do servidor'))).toEqual({
      mensagem: SEM_TRANSMITIR,
      ofertaFora: false,
    });
  });

  it('erro sem mensagem cai no texto padrão', () => {
    expect(desfechoDoAceite(erro(undefined, undefined)).mensagem).toBe(OFERTA_INDISPONIVEL);
  });
});
