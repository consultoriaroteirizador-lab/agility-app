import React from 'react';
import { Image, View } from 'react-native';

import * as ImageManipulator from 'expo-image-manipulator';
import type { ImagePickerAsset } from 'expo-image-picker';
import { captureRef } from 'react-native-view-shot';
import TestRenderer, { act } from 'react-test-renderer';

import { useProofStamper } from '../useProofStamper';

jest.mock('react-native-view-shot', () => ({ captureRef: jest.fn() }));
jest.mock('expo-image-manipulator', () => ({
    manipulateAsync: jest.fn(),
    SaveFormat: { JPEG: 'jpeg' },
}));

const mockManipulate = ImageManipulator.manipulateAsync as jest.Mock;
const mockCapture = captureRef as jest.Mock;

const ORIGINAL = {
    uri: 'file://camera.jpg',
    width: 3000,
    height: 4000,
    type: 'image',
    mimeType: 'image/jpeg',
    fileName: 'camera.jpg',
} as ImagePickerAsset;

let api!: ReturnType<typeof useProofStamper>;

function Host() {
    api = useProofStamper();
    return <View>{api.canvas}</View>;
}

/** Deixa as promessas encadeadas (manipulate → setState → rAF → capture) andarem. */
async function flush() {
    await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
    });
}

function montar() {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
        renderer = TestRenderer.create(<Host />);
    });
    return renderer;
}

/** `findAllByType(Image)` não tipa: o @types/react do test-renderer é outra cópia. */
function imagens(renderer: TestRenderer.ReactTestRenderer) {
    return renderer.root.findAll((n) => n.type === (Image as unknown));
}

/** Dispara o `onLoad` da imagem do canvas (o que o aparelho faz quando decodifica). */
async function carregarImagem(renderer: TestRenderer.ReactTestRenderer) {
    const img = imagens(renderer)[0];
    await act(async () => {
        img.props.onLoad?.({ nativeEvent: { source: { width: 768, height: 1024 } } });
    });
    await flush();
}

describe('useProofStamper', () => {
    let errorSpy: jest.SpyInstance;

    beforeEach(() => {
        jest.clearAllMocks();
        mockManipulate.mockResolvedValue({ uri: 'file://reduzida.jpg', width: 768, height: 1024 });
        errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        errorSpy.mockRestore();
    });

    it('reduz pelo lado maior, desenha e devolve o asset com a uri carimbada', async () => {
        mockCapture.mockResolvedValue('file://carimbada.jpg');
        const renderer = montar();

        let resultado: ImagePickerAsset | undefined;
        act(() => {
            void api.stampAsset(ORIGINAL, ['AGILITY · linha 1', 'GPS indisponível']).then((r) => {
                resultado = r;
            });
        });
        await flush();

        expect(mockManipulate).toHaveBeenCalledWith(
            'file://camera.jpg',
            [{ resize: { height: 1024 } }],
            expect.objectContaining({ compress: 0.8, format: 'jpeg' }),
        );
        // A faixa está no canvas antes da captura.
        const textos = renderer.root.findAll((n) => n.props.children === 'GPS indisponível');
        expect(textos.length).toBeGreaterThan(0);

        await carregarImagem(renderer);

        expect(mockCapture).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ format: 'jpg', quality: 0.8, width: 768, height: 1024 }),
        );
        expect(resultado).toEqual(
            expect.objectContaining({ uri: 'file://carimbada.jpg', width: 768, height: 1024, mimeType: 'image/jpeg' }),
        );
        // Desenho terminado: o canvas sai da árvore.
        expect(imagens(renderer)).toHaveLength(0);
    });

    it('captureRef lança → devolve o asset ORIGINAL e registra a falha', async () => {
        const erro = new Error('sem memória');
        mockCapture.mockImplementation(() => Promise.reject(erro));
        const renderer = montar();

        let resultado: ImagePickerAsset | undefined;
        act(() => {
            void api.stampAsset(ORIGINAL, ['x']).then((r) => {
                resultado = r;
            });
        });
        await flush();
        await carregarImagem(renderer);

        expect(resultado).toBe(ORIGINAL);
        expect(errorSpy).toHaveBeenCalledWith('[carimbo] falha ao desenhar', erro);
    });

    it('manipulateAsync lança → devolve o ORIGINAL', async () => {
        mockManipulate.mockImplementation(() => Promise.reject(new Error('decode')));
        montar();

        let resultado: ImagePickerAsset | undefined;
        act(() => {
            void api.stampAsset(ORIGINAL, ['x']).then((r) => {
                resultado = r;
            });
        });
        await flush();

        expect(resultado).toBe(ORIGINAL);
        expect(errorSpy).toHaveBeenCalledWith('[carimbo] falha ao desenhar', expect.any(Error));
    });

    it('desmontar com desenho pendente → a promessa resolve com o original', async () => {
        const renderer = montar();

        let resultado: ImagePickerAsset | undefined;
        act(() => {
            void api.stampAsset(ORIGINAL, ['x']).then((r) => {
                resultado = r;
            });
        });
        await flush();
        act(() => {
            renderer.unmount();
        });
        await flush();

        expect(resultado).toBe(ORIGINAL);
        expect(mockCapture).not.toHaveBeenCalled();
    });

    it('enfileira: a segunda foto espera a primeira e nenhuma se perde', async () => {
        mockCapture.mockResolvedValueOnce('file://um.jpg').mockResolvedValueOnce('file://dois.jpg');
        mockManipulate
            .mockResolvedValueOnce({ uri: 'file://r1.jpg', width: 768, height: 1024 })
            .mockResolvedValueOnce({ uri: 'file://r2.jpg', width: 1024, height: 768 });
        const renderer = montar();

        const resultados: string[] = [];
        act(() => {
            void api.stampAsset(ORIGINAL, ['a']).then((r) => resultados.push(r.uri));
            void api.stampAsset({ ...ORIGINAL, uri: 'file://camera2.jpg' }, ['b']).then((r) => resultados.push(r.uri));
        });
        await flush();
        // Só um desenho por vez.
        expect(mockManipulate).toHaveBeenCalledTimes(1);

        await carregarImagem(renderer);
        expect(resultados).toEqual(['file://um.jpg']);

        await carregarImagem(renderer);
        expect(resultados).toEqual(['file://um.jpg', 'file://dois.jpg']);
        expect(mockCapture).toHaveBeenLastCalledWith(
            expect.anything(),
            expect.objectContaining({ width: 1024, height: 768 }),
        );
    });

    it('desenho que não termina em 10 s → devolve o original', async () => {
        jest.useFakeTimers();
        try {
            montar();
            let resultado: ImagePickerAsset | undefined;
            await act(async () => {
                void api.stampAsset(ORIGINAL, ['x']).then((r) => {
                    resultado = r;
                });
            });
            // A imagem nunca carrega.
            await act(async () => {
                jest.advanceTimersByTime(10000);
            });

            expect(resultado).toBe(ORIGINAL);
            expect(errorSpy).toHaveBeenCalledWith('[carimbo] falha ao desenhar', expect.any(Error));
        } finally {
            jest.useRealTimers();
        }
    });
});
