/**
 * `Routing.totalValue` é REAIS (não centavos, ao contrário do resto do dinheiro do app).
 * O card da home formata com o `formatCurrency` LOCAL de `_rotas/utils/format`, que não
 * divide por 100. Trocar pelo `@/utils/formatCurrency` (centavos) faria R$ 850 virar R$ 8,50:
 * este teste segura essa troca (achado 5 da revisão final da F5b).
 */
import React from 'react';

import { ThemeProvider } from '@shopify/restyle';
import TestRenderer, { act } from 'react-test-renderer';

import type { RoutingResponse } from '@/domain/agility/routing/dto';
import { RoutingStatus } from '@/domain/agility/routing/dto/types';
import { theme } from '@/theme';

import { RouteItem } from '../RouteItem';


function renderRoute(totalValue: number) {
    const route = {
        id: 'rota-1',
        code: 'R-1',
        status: RoutingStatus.ASSIGNED,
        totalValue,
        totalServices: 3,
    } as unknown as RoutingResponse;
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <RouteItem route={route} onPress={jest.fn()} />
            </ThemeProvider>,
        );
    });
    return tree;
}

const textos = (tree: TestRenderer.ReactTestRenderer) =>
    tree.root.findAll((n) => typeof n.props.children === 'string').map((n) => n.props.children as string);

describe('RouteItem — "Iniciada há X" anda com o relógio', () => {
    beforeEach(() => {
        jest.useFakeTimers({ now: new Date('2026-12-20T03:05:00.000Z') });
    });
    afterEach(() => {
        jest.useRealTimers();
    });

    function renderEmAndamento(startedAt: string) {
        const route = {
            id: 'rota-1',
            code: 'R-1',
            status: RoutingStatus.IN_PROGRESS,
            startedAt,
            totalValue: 0,
            totalServices: 3,
        } as unknown as RoutingResponse;
        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(
                <ThemeProvider theme={theme}>
                    <RouteItem route={route} onPress={jest.fn()} />
                </ThemeProvider>,
            );
        });
        return tree;
    }

    it('25 minutos depois do início o card mostra "Iniciada há 25 minutos", sem re-render de fora', () => {
        const tree = renderEmAndamento('2026-12-20T03:04:59.000Z');
        expect(textos(tree)).toContain('Iniciada agora');

        act(() => {
            jest.advanceTimersByTime(25 * 60_000);
        });

        expect(textos(tree)).toContain('Iniciada há 25 minutos');
    });

    it('início no futuro (relógio do aparelho atrás) mostra "Iniciada agora"', () => {
        const tree = renderEmAndamento('2026-12-20T03:05:04.000Z');
        expect(textos(tree)).toContain('Iniciada agora');
    });
});

describe('RouteItem — valor da rota', () => {
    it('totalValue em reais: R$ 850 aparece como R$ 850,00, não R$ 8,50', () => {
        const tree = renderRoute(850);
        expect(textos(tree)).toContain('R$ 850,00');
        expect(textos(tree)).not.toContain('R$ 8,50');
    });

    it('milhar com separador: 1234.5 reais vira R$ 1.234,50', () => {
        const tree = renderRoute(1234.5);
        expect(textos(tree)).toContain('R$ 1.234,50');
    });
});
