/**
 * Backlog das fases 3D e 4, item 7: o cabeçalho do modal do check mostra o S/N ao lado do SKU.
 */
import React from 'react';

import { ThemeProvider } from '@shopify/restyle';
import { onlineManager } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import type { ServiceLine } from '@/domain/agility/service/dto/response/service-line.response';
import { theme } from '@/theme';


import { ItemCheckModal } from '../ItemCheckModal';

jest.mock('react-native-webview', () => ({ WebView: () => null }));
jest.mock('@react-native-async-storage/async-storage', () =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-background-geolocation', () => ({
    __esModule: true,
    default: { ready: jest.fn(), onLocation: jest.fn(), removeListeners: jest.fn() },
}));
jest.mock('@/components/Icon/LocalIcon', () => ({ LocalIcon: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialIcons: () => null }));
jest.mock('@/components/Input/Input', () => ({ Input: () => null }));
jest.mock('@/hooks/useAppSafeArea', () => ({ useAppSafeArea: () => ({ top: 20, bottom: 20 }) }));

const mockUploadFoto = jest.fn();
jest.mock('@/domain/agility/service/serviceUploadUtils', () => ({
    uploadMultipleServicePhotos: (...a: unknown[]) => mockUploadFoto(...a),
}));

const linha = (over: Partial<ServiceLine>): ServiceLine =>
    ({ id: 'l', material: 'MODEM A', quantity: 1, status: 'PENDING', createdAt: '', updatedAt: '', ...over }) as ServiceLine;

function render(item: ServiceLine, context?: 'delivery' | 'pickup' | 'equipment') {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <ItemCheckModal visible item={item} onClose={jest.fn()} onConfirm={jest.fn()} context={context} />
            </ThemeProvider>,
        );
    });
    return tree;
}

const temTexto = (t: TestRenderer.ReactTestRenderer, s: string) => t.root.findAll((n) => n.props.children === s).length > 0;

it('o modal do check mostra o S/N ao lado do SKU', () => {
    const t = render(linha({ sku: 'MOD-1', serialNumber: 'SN-A' }));
    expect(temTexto(t, '• S/N: SN-A')).toBe(true);
});

it('a linha Quantidade/SKU/S/N do modal quebra em vez de sair da tela (360 dp)', () => {
    const t = render(linha({ sku: 'ONT-F670L', serialNumber: 'ZTEGC8A1B2C3' }));
    let no: TestRenderer.ReactTestInstance | null = t.root.findAll((n) => n.props.children === '• S/N: ZTEGC8A1B2C3')[0];
    while (no && no.props.flexDirection !== 'row') no = no.parent;
    expect(no).not.toBeNull();
    expect(no?.props.flexWrap).toBe('wrap');
});

it('o modal do check sem série não mostra "S/N"', () => {
    const t = render(linha({ sku: 'MOD-1', serialNumber: null }));
    const comSN = t.root.findAll(
        (n) => (typeof n.props.children === 'string' && n.props.children.includes('S/N')) ||
            (Array.isArray(n.props.children) && n.props.children.some((c: unknown) => typeof c === 'string' && c.includes('S/N'))),
    );
    expect(comSN.length).toBe(0);
});

function escolher(t: TestRenderer.ReactTestRenderer, rotulo: string) {
    let no: TestRenderer.ReactTestInstance | null = t.root.findAll((n) => n.props.children === rotulo)[0];
    while (no && typeof no.props.onPress !== 'function') no = no.parent;
    act(() => no?.props.onPress());
}

const botaoConfirmar = (t: TestRenderer.ReactTestRenderer) => t.root.findAll((n) => n.props.title === 'Confirmar' && 'disabled' in n.props)[0];

it('em DAMAGED sem foto o Confirmar fica desabilitado', () => {
    const t = render(linha({}));
    expect(botaoConfirmar(t).props.disabled).toBeFalsy();
    escolher(t, 'Danificado');
    expect(botaoConfirmar(t).props.disabled).toBe(true);
});

it('no contexto de equipamento a opção Recusado não aparece', () => {
    expect(temTexto(render(linha({}), 'equipment'), 'Recusado')).toBe(false);
    expect(temTexto(render(linha({}), 'delivery'), 'Recusado')).toBe(true);
});

it('o modal do check mostra o compartimento do item quando ele vem', () => {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <ItemCheckModal visible item={linha({})} onClose={jest.fn()} onConfirm={jest.fn()} compartimento="Compartimento 2" />
            </ThemeProvider>,
        );
    });
    expect(temTexto(tree, 'Compartimento 2')).toBe(true);
    expect(temTexto(render(linha({})), 'Compartimento 2')).toBe(false);
});

describe('foto da avaria sem rede (Task 11)', () => {
    afterEach(() => {
        onlineManager.setOnline(true);
        mockUploadFoto.mockReset();
    });

    function renderComConfirm() {
        const onConfirm = jest.fn();
        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(
                <ThemeProvider theme={theme}>
                    <ItemCheckModal visible item={linha({})} onClose={jest.fn()} onConfirm={onConfirm} serviceId="s1" />
                </ThemeProvider>,
            );
        });
        return { tree, onConfirm };
    }

    const escolherFoto = async (t: TestRenderer.ReactTestRenderer, uri: string) => {
        const picker = t.root.findAll((n) => typeof n.props.onPhotosChange === 'function')[0];
        await act(async () => {
            await picker.props.onPhotosChange([{ uri, width: 1, height: 1 }]);
        });
    };

    it('offline: a foto fica no aparelho e o Danificado confirma com a URI local (a fila sobe depois)', async () => {
        onlineManager.setOnline(false);
        const { tree, onConfirm } = renderComConfirm();
        escolher(tree, 'Danificado');

        await escolherFoto(tree, 'file:///fotos/dano.jpg');

        expect(mockUploadFoto).not.toHaveBeenCalled();
        expect(botaoConfirmar(tree).props.disabled).toBeFalsy();
        act(() => botaoConfirmar(tree).props.onPress());
        expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ status: 'DAMAGED', photoProof: 'file:///fotos/dano.jpg' }));
    });

    it('a rede cai no upload: a foto fica no aparelho em vez de sumir', async () => {
        mockUploadFoto.mockRejectedValue({ error: { code: 'AU-000' } });
        const { tree, onConfirm } = renderComConfirm();
        escolher(tree, 'Danificado');

        await escolherFoto(tree, 'file:///fotos/dano2.jpg');

        expect(botaoConfirmar(tree).props.disabled).toBeFalsy();
        act(() => botaoConfirmar(tree).props.onPress());
        expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ photoProof: 'file:///fotos/dano2.jpg' }));
    });
});
