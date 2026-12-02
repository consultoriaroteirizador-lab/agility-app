import React from 'react';

import { ThemeProvider } from '@shopify/restyle';
import TestRenderer, { act } from 'react-test-renderer';

import { theme } from '@/theme';

import { MultiPhotoPicker } from '..';

jest.mock('expo-image-picker', () => ({
    MediaTypeOptions: { Images: 'Images' },
    requestCameraPermissionsAsync: jest.fn(),
    requestMediaLibraryPermissionsAsync: jest.fn(),
    launchCameraAsync: jest.fn(),
    launchImageLibraryAsync: jest.fn(),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null, MaterialIcons: () => null }));

/**
 * Ícones dos botões de adicionar: "add" é a galeria, "photo-camera" a câmera. Contar nós com onPress não serve:
 * cada TouchableOpacity aparece duas vezes na árvore do test-renderer.
 */
function icones(allowGallery?: boolean) {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <MultiPhotoPicker photos={[]} onPhotosChange={jest.fn()} maxPhotos={1} {...(allowGallery === undefined ? {} : { allowGallery })} />
            </ThemeProvider>,
        );
    });
    return tree.root.findAll((n) => typeof n.type !== 'string' && typeof n.props.name === 'string').map((n) => n.props.name as string);
}

it('padrão: câmera e galeria', () => {
    const nomes = icones();
    expect(nomes).toContain('add');
    expect(nomes).toContain('photo-camera');
});

it('allowGallery=false: só a câmera', () => {
    const nomes = icones(false);
    expect(nomes).not.toContain('add');
    expect(nomes).toContain('photo-camera');
});

it('processCapture: a foto da câmera que chega em onPhotosChange é a devolvida por ele', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ImagePicker = require('expo-image-picker');
    const original = { uri: 'file://camera.jpg', width: 3000, height: 4000 };
    const carimbada = { uri: 'file://carimbada.jpg', width: 768, height: 1024 };
    ImagePicker.requestCameraPermissionsAsync.mockResolvedValue({ status: 'granted' });
    ImagePicker.launchCameraAsync.mockResolvedValue({ canceled: false, assets: [original] });
    const processCapture = jest.fn().mockResolvedValue(carimbada);
    const onPhotosChange = jest.fn();

    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <MultiPhotoPicker photos={[]} onPhotosChange={onPhotosChange} processCapture={processCapture} />
            </ThemeProvider>,
        );
    });
    const botaoCamera = tree.root.findAll(
        (n) => typeof n.props.onPress === 'function' && n.findAll((c) => c.props.name === 'photo-camera').length > 0,
    )[0];
    await act(async () => {
        await botaoCamera.props.onPress();
    });

    expect(processCapture).toHaveBeenCalledWith(original);
    expect(onPhotosChange).toHaveBeenCalledWith([carimbada]);
    act(() => tree.unmount());
});

it('processCapture demorado: não abre a câmera de novo e anexa sobre a lista ATUAL (nenhuma foto se perde ou ressuscita)', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ImagePicker = require('expo-image-picker');
    const original = { uri: 'file://camera.jpg', width: 3000, height: 4000 };
    const carimbada = { uri: 'file://carimbada.jpg', width: 768, height: 1024 };
    const antiga = { uri: 'file://antiga.jpg', width: 10, height: 10 };
    const outra = { uri: 'file://outra.jpg', width: 10, height: 10 };
    ImagePicker.requestCameraPermissionsAsync.mockResolvedValue({ status: 'granted' });
    ImagePicker.launchCameraAsync.mockClear();
    ImagePicker.launchCameraAsync.mockResolvedValue({ canceled: false, assets: [original] });
    let liberar!: (a: typeof carimbada) => void;
    const processCapture = jest.fn(() => new Promise<typeof carimbada>((r) => { liberar = r; }));
    const onPhotosChange = jest.fn();

    const ui = (photos: typeof antiga[]) => (
        <ThemeProvider theme={theme}>
            <MultiPhotoPicker photos={photos as never} onPhotosChange={onPhotosChange} processCapture={processCapture as never} />
        </ThemeProvider>
    );
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(ui([antiga]));
    });
    const botaoCamera = () => tree.root.findAll(
        (n) => typeof n.props.onPress === 'function' && n.findAll((c) => c.props.name === 'photo-camera').length > 0,
    )[0];

    let primeira!: Promise<void>;
    await act(async () => {
        primeira = botaoCamera().props.onPress();
    });
    // Segundo toque enquanto carimba: ignorado.
    await act(async () => {
        await botaoCamera()?.props.onPress();
    });
    expect(ImagePicker.launchCameraAsync).toHaveBeenCalledTimes(1);

    // A lista muda durante o carimbo (o motorista removeu a antiga, outra chegou).
    act(() => {
        tree.update(ui([outra]));
    });
    await act(async () => {
        liberar(carimbada);
        await primeira;
    });

    expect(onPhotosChange).toHaveBeenLastCalledWith([outra, carimbada]);
    // A FlatList arma um timer interno: desmontar evita log depois do fim do teste.
    act(() => tree.unmount());
});

describe('carimbo pendente', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ImagePicker = require('expo-image-picker');
    const original = { uri: 'file://camera.jpg', width: 3000, height: 4000 };
    const carimbada = { uri: 'file://carimbada.jpg', width: 768, height: 1024 };

    function montar(extra: Record<string, unknown>) {
        ImagePicker.requestCameraPermissionsAsync.mockResolvedValue({ status: 'granted' });
        ImagePicker.launchCameraAsync.mockResolvedValue({ canceled: false, assets: [original] });
        let liberar!: (a: typeof carimbada) => void;
        const processCapture = jest.fn(() => new Promise<typeof carimbada>((r) => { liberar = r; }));
        const onPhotosChange = jest.fn();
        let tree!: TestRenderer.ReactTestRenderer;
        act(() => {
            tree = TestRenderer.create(
                <ThemeProvider theme={theme}>
                    <MultiPhotoPicker photos={[]} onPhotosChange={onPhotosChange} processCapture={processCapture as never} {...extra} />
                </ThemeProvider>,
            );
        });
        const botaoCamera = tree.root.findAll(
            (n) => typeof n.props.onPress === 'function' && n.findAll((c) => c.props.name === 'photo-camera').length > 0,
        )[0];
        return { tree, botaoCamera, onPhotosChange, liberar: (a: typeof carimbada) => liberar(a) };
    }

    it('tela saiu com o carimbo pendente → a foto (original, sem carimbo) é descartada', async () => {
        const { tree, botaoCamera, onPhotosChange, liberar } = montar({});
        let pendente!: Promise<void>;
        await act(async () => {
            pendente = botaoCamera.props.onPress();
        });
        act(() => tree.unmount());
        await act(async () => {
            liberar(original as never);
            await pendente;
        });
        expect(onPhotosChange).not.toHaveBeenCalled();
    });

    it('onBusyChange avisa a tela: true enquanto carimba, false quando a foto entra', async () => {
        const onBusyChange = jest.fn();
        const { tree, botaoCamera, onPhotosChange, liberar } = montar({ onBusyChange });
        let pendente!: Promise<void>;
        await act(async () => {
            pendente = botaoCamera.props.onPress();
        });
        expect(onBusyChange).toHaveBeenLastCalledWith(true);
        await act(async () => {
            liberar(carimbada);
            await pendente;
        });
        expect(onBusyChange).toHaveBeenLastCalledWith(false);
        expect(onPhotosChange).toHaveBeenCalledWith([carimbada]);
        act(() => tree.unmount());
    });
});
