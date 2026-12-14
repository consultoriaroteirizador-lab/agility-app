import { refreshRecusado } from '../refreshFailure';

describe('refreshRecusado', () => {
  it('sem rede (AU-000) não é recusa', () => {
    expect(refreshRecusado({ error: { code: 'AU-000' } })).toBe(false);
  });
  it('timeout não é recusa', () => {
    expect(refreshRecusado({ error: { code: 'AU-000', timeout: true } })).toBe(false);
  });
  it('5xx não é recusa', () => {
    expect(refreshRecusado({ response: { status: 503 } })).toBe(false);
  });
  it('4xx é recusa', () => {
    expect(refreshRecusado({ response: { status: 400 } })).toBe(true);
  });
  it('erro que não é de rede é recusa', () => {
    expect(refreshRecusado(new Error('x'))).toBe(true);
  });
});
