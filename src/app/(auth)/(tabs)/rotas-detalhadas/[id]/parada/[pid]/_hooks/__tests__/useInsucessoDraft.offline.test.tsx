/**
 * Foto do insucesso tirada sem rede: fica no aparelho como 'offline' (sem a marca "Falhou"), como na entrega. Ela
 * vai pela fila no registro, que a sobe antes de enviar.
 */
import React from 'react';

import { onlineManager } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { useInsucessoDraft } from '../useInsucessoDraft';

const mockUpload = jest.fn();
jest.mock('@/domain/agility/service/serviceUploadUtils', () => ({
    uploadMultipleServicePhotos: (...a: unknown[]) => mockUpload(...a),
}));
jest.mock('@/domain/agility/service/useCase', () => ({
    useGetServiceDraft: () => ({ draft: null, draftUpdatedAt: null, isFetched: true }),
    useSaveServiceDraft: () => ({ saveDraft: jest.fn() }),
}));
jest.mock('@/services/storage/paradaDraftStorage', () => ({
    clearParadaDraft: jest.fn().mockResolvedValue(undefined),
    loadParadaDraft: jest.fn().mockResolvedValue(null),
    saveParadaDraft: jest.fn().mockResolvedValue(undefined),
}));

const ERRO_DE_REDE = { success: false, error: { message: 'Sem conexão', code: 'AU-000' } };
const FOTO = { uri: 'file://foto.jpg', width: 1, height: 1 } as never;

const flush = async () => {
    for (let i = 0; i < 3; i++) {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }
};

async function montar() {
    const ref: { current?: ReturnType<typeof useInsucessoDraft> } = {};
    function Probe() {
        ref.current = useInsucessoDraft('svc-1');
        return null;
    }
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(<Probe />);
    });
    await flush();
    return { tree, draft: () => ref.current! };
}

afterEach(() => {
    onlineManager.setOnline(true);
    mockUpload.mockReset();
});

describe('useInsucessoDraft sem rede', () => {
    it('sem rede: a foto fica no aparelho como offline, sem tentar subir e sem "Falhou"', async () => {
        onlineManager.setOnline(false);
        const { tree, draft } = await montar();
        await act(async () => draft().addPhotos([FOTO]));
        await flush();

        expect(mockUpload).not.toHaveBeenCalled();
        expect(draft().photos[0]).toMatchObject({ __uploadStatus: 'offline', __localUri: 'file://foto.jpg' });
        act(() => tree.unmount());
    });

    it('a subida cai por rede: offline, não "Falhou"', async () => {
        mockUpload.mockRejectedValue(ERRO_DE_REDE);
        const { tree, draft } = await montar();
        await act(async () => draft().addPhotos([FOTO]));
        await flush();

        expect(mockUpload).toHaveBeenCalledTimes(1);
        expect(draft().photos[0].__uploadStatus).toBe('offline');
        act(() => tree.unmount());
    });

    it('recusa do servidor na subida: continua "Falhou" (o motorista toca para tentar de novo)', async () => {
        mockUpload.mockRejectedValue({ success: false, error: { message: 'x' }, response: { status: 400 } });
        const { tree, draft } = await montar();
        await act(async () => draft().addPhotos([FOTO]));
        await flush();

        expect(draft().photos[0].__uploadStatus).toBe('failed');
        act(() => tree.unmount());
    });

    it('a foto que ficou no aparelho não entra em laço de subida (a fila a leva no registro)', async () => {
        mockUpload.mockRejectedValue(ERRO_DE_REDE);
        const { tree, draft } = await montar();
        await act(async () => draft().addPhotos([FOTO]));
        await flush();
        await flush();

        expect(mockUpload).toHaveBeenCalledTimes(1);
        expect(draft().getUploadedPhotoUrls()).toEqual([]);
        act(() => tree.unmount());
    });
});
