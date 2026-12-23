import type { ServiceResponse } from '@/domain/agility/service/dto';

import { exibicaoDaParada, serviceTypeLabelDe } from '../stopDisplay';

const servico = (over: Partial<ServiceResponse> = {}) =>
  ({
    id: 's1',
    serviceType: 'DELIVERY',
    fantasyName: 'Mercado',
    address: { street: 'Rua A', number: '10', latitude: -22.9, longitude: -47.06 },
    estimatedArrival: null,
    estimatedCompletion: null,
    ...over,
  }) as unknown as ServiceResponse;

describe('serviceTypeLabelDe', () => {
  it.each([
    ['DELIVERY', 'Entrega'],
    ['PICKUP', 'Coleta'],
    ['SERVICE', 'Serviço'],
    ['TRANSFER', 'Transferência'],
    ['RETURN', 'Retorno'],
    ['OUTRO', 'OUTRO'],
  ])('%s → %s', (tipo, rotulo) => {
    expect(serviceTypeLabelDe({ serviceType: tipo } as never)).toBe(rotulo);
  });

  it('sem pedido: "Serviço"', () => {
    expect(serviceTypeLabelDe(null)).toBe('Serviço');
  });
});

describe('exibicaoDaParada', () => {
  it('cliente cai para o responsável e depois para "Cliente"', () => {
    expect(exibicaoDaParada(servico({ fantasyName: null as never, responsible: 'Ana' } as never), null, 'Entrega').customerName).toBe('Ana');
    expect(exibicaoDaParada(servico({ fantasyName: null as never }), null, 'Entrega').customerName).toBe('Cliente');
  });

  it('sem ETA não mostra horário', () => {
    expect(exibicaoDaParada(servico(), null, 'Entrega').horarioLabel).toBe('');
  });

  it('destino do GPS só com coordenada válida', () => {
    expect(exibicaoDaParada(servico(), null, 'Entrega').navigationDestination).toMatchObject({ latitude: -22.9, longitude: -47.06, name: 'Mercado', type: 'Entrega' });
    expect(exibicaoDaParada(servico({ address: null }), null, 'Entrega').navigationDestination).toBeNull();
  });

  it('coordenada do endereço buscado quando o pedido não traz endereço', () => {
    const buscado = { formattedAddress: 'Rua B, 20', latitude: -23, longitude: -46 };
    const exibicao = exibicaoDaParada(servico({ address: null }), buscado, 'Entrega');
    expect(exibicao.latitude).toBe(-23);
    expect(exibicao.longitude).toBe(-46);
    // Comportamento de hoje: `formatAddress(null)` devolve "Endereço não informado" (nunca
    // null), então o título não usa o endereço buscado nem os fallbacks seguintes.
    expect(exibicao.addressText).toBe('Endereço não informado');
  });
});
