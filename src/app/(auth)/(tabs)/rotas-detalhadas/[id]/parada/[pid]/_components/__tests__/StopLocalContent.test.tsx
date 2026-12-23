/**
 * Origem → destino do TRANSFER na aba "Local": o lado sem endereço mostra "Origem não informada" /
 * "Destino não informado". Antes o `formatAddress` devolvia "Endereço não informado" e o fallback nunca aparecia.
 */
import React from 'react';

import { ThemeProvider } from '@shopify/restyle';
import TestRenderer, { act } from 'react-test-renderer';

import type { ServiceResponse } from '@/domain/agility/service/dto';
import { theme } from '@/theme';

import { StopLocalContent } from '../StopLocalContent';

// `jest.mock` sobe para o topo do arquivo (babel-jest): vale antes do import acima.
jest.mock('@/components/Icon/LocalIcon', () => ({ LocalIcon: () => null }));
jest.mock('../shared/TentativasAnteriores', () => ({ TentativasAnteriores: () => null }));

const transfer = (over: Partial<ServiceResponse>) =>
    ({ id: 's1', serviceType: 'TRANSFER', pickupAddress: null, deliveryAddress: null, ...over }) as unknown as ServiceResponse;

function textos(service: ServiceResponse): string[] {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <StopLocalContent service={service} customerName="Mercado" serviceTypeLabel="Transferência" onOpenSupport={jest.fn()} actions={null} />
            </ThemeProvider>,
        );
    });
    return tree.root.findAll((n) => typeof n.props.children === 'string').map((n) => n.props.children as string);
}

describe('StopLocalContent — origem e destino do TRANSFER', () => {
    it('sem destino: "Destino não informado"', () => {
        const t = textos(transfer({ pickupAddress: { formattedAddress: 'CD Campinas' } as never }));
        expect(t).toContain('CD Campinas');
        expect(t).toContain('Destino não informado');
        expect(t).not.toContain('Endereço não informado');
    });

    it('sem origem: "Origem não informada"', () => {
        const t = textos(transfer({ deliveryAddress: { street: 'Rua B', number: '20' } as never }));
        expect(t).toContain('Origem não informada');
        expect(t).toContain('Rua B, 20');
    });
});
