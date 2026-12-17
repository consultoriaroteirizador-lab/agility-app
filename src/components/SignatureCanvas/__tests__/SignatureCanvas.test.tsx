/**
 * O quadro de assinatura não deixa passar assinatura vazia: "Confirmar" sem desenho, ou com o canvas devolvendo uma
 * imagem que não é imagem (o PNG de 3 bytes de 17/12), avisa no quadro e não chama o `onSave`.
 */
import React from 'react';

import TestRenderer, { act } from 'react-test-renderer';

import { ASSINATURA_VAZIA, assinaturaTemDesenho } from '../SignatureCanvas';

type PadProps = { onOK: (s: string) => unknown; onEmpty: () => void; onBegin?: () => void };
let mockPad: PadProps;
// Sem JSX na fábrica: o React Compiler injetaria o cache `_c`, que o jest.mock recusa.
jest.mock('react-native-signature-canvas', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { forwardRef } = require('react');
    const Pad = forwardRef((props: PadProps, _ref: unknown) => {
        mockPad = props;
        return null;
    });
    Pad.displayName = 'SignaturePadMock';
    return Pad;
});
jest.mock('@shopify/restyle', () => ({
    ...jest.requireActual('@shopify/restyle'),
    useTheme: () => ({ colors: { white: '#fff' } }),
}));
jest.mock('../../BoxBackGround/BoxBackGround', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    return { Box: (p: { children?: unknown }) => createElement(View, null, p.children) };
});
jest.mock('../../RestyleComponent/RestyleComponent', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    return { TouchableOpacityBox: (p: { children?: unknown }) => createElement(View, null, p.children) };
});
jest.mock('../../Text/Text', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Text } = require('react-native');
    return { Text: (p: { children?: unknown }) => createElement(Text, null, p.children) };
});
jest.mock('../../ActivityIndicator/ActivityIndicator', () => ({ ActivityIndicator: () => null }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const SignatureCanvas = require('../SignatureCanvas').default;

/** Um PNG com desenho de verdade é bem maior que o mínimo: 300 bytes bastam para o teste. */
const COM_DESENHO = `data:image/png;base64,${Buffer.alloc(300, 7).toString('base64')}`;
const PNG_DE_3_BYTES = `data:image/png;base64,${Buffer.from([1, 2, 3]).toString('base64')}`;

describe('assinaturaTemDesenho', () => {
    it('aceita uma imagem de verdade', () => {
        expect(assinaturaTemDesenho(COM_DESENHO)).toBe(true);
    });
    it.each([
        ['o PNG de 3 bytes', PNG_DE_3_BYTES],
        ['o canvas sem tamanho', 'data:,'],
        ['texto vazio', ''],
        ['null', null],
        ['algo que não é imagem', `data:text/plain;base64,${Buffer.alloc(300).toString('base64')}`],
    ])('recusa %s', (_nome, valor) => {
        expect(assinaturaTemDesenho(valor)).toBe(false);
    });
});

describe('SignatureCanvas', () => {
    function montar() {
        const onSave = jest.fn();
        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(<SignatureCanvas onClear={jest.fn()} onSave={onSave} />);
        });
        const texto = () => JSON.stringify(tree.toJSON());
        return { onSave, texto };
    }

    it('com desenho: salva e não avisa', async () => {
        const { onSave, texto } = montar();
        await act(async () => {
            await mockPad.onOK(COM_DESENHO);
        });
        expect(onSave).toHaveBeenCalledWith(COM_DESENHO);
        expect(texto()).not.toContain(ASSINATURA_VAZIA);
    });

    it('imagem vazia do canvas: não salva e avisa no quadro', async () => {
        const { onSave, texto } = montar();
        await act(async () => {
            await mockPad.onOK(PNG_DE_3_BYTES);
        });
        expect(onSave).not.toHaveBeenCalled();
        expect(texto()).toContain(ASSINATURA_VAZIA);
    });

    it('confirmar sem desenhar: avisa, e o aviso some ao começar a desenhar', () => {
        const { onSave, texto } = montar();
        act(() => mockPad.onEmpty());
        expect(texto()).toContain(ASSINATURA_VAZIA);
        act(() => mockPad.onBegin?.());
        expect(texto()).not.toContain(ASSINATURA_VAZIA);
        expect(onSave).not.toHaveBeenCalled();
    });
});
