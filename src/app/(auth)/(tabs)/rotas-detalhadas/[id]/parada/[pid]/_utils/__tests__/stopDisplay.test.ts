import type { ServiceResponse } from '@/domain/agility/service/dto';

import { enderecoOuNull, exibicaoDaParada, serviceTypeLabelDe } from '../stopDisplay';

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
    // O título mostra o endereço buscado por `addressId` (antes ficava "Endereço não informado").
    expect(exibicao.addressText).toBe('Rua B, 20');
  });

  it('título usa o endereço do próprio pedido quando ele existe', () => {
    const buscado = { formattedAddress: 'Rua B, 20', latitude: -23, longitude: -46 };
    expect(exibicaoDaParada(servico(), buscado, 'Entrega').addressText).toBe('Rua A, 10');
  });

  it('sem endereço no pedido nem buscado: "Endereço ID: …" e depois "Endereço não disponível"', () => {
    expect(exibicaoDaParada(servico({ address: null, addressId: 'a9' } as never), null, 'Entrega').addressText).toBe('Endereço ID: a9');
    expect(exibicaoDaParada(servico({ address: null }), null, 'Entrega').addressText).toBe('Endereço não disponível');
  });

  it('endereço do pedido sem nenhum campo preenchido conta como ausente', () => {
    const buscado = { formattedAddress: 'Rua B, 20', latitude: -23, longitude: -46 };
    expect(exibicaoDaParada(servico({ address: {} as never }), buscado, 'Entrega').addressText).toBe('Rua B, 20');
  });
});

describe('enderecoOuNull', () => {
  it('sem endereço: null (o `formatAddress` devolveria "Endereço não informado")', () => {
    expect(enderecoOuNull(null)).toBeNull();
    expect(enderecoOuNull(undefined)).toBeNull();
  });

  it('endereço sem nenhum campo: null', () => {
    expect(enderecoOuNull({} as never)).toBeNull();
  });

  it('com endereço: o texto do `formatAddress`', () => {
    expect(enderecoOuNull({ formattedAddress: 'Av. X, 1' } as never)).toBe('Av. X, 1');
    expect(enderecoOuNull({ street: 'Rua A', number: '10' } as never)).toBe('Rua A, 10');
  });
});
