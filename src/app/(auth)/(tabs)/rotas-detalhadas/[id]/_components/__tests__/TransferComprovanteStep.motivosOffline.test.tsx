/**
 * Entrega no CD sem rede: os motivos de "pedido não recebido" vêm do espelho do aparelho. A query precisa falhar
 * (networkMode 'always'); pausada, o espelho nunca era lido.
 */
import React from 'react';

import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { TransferComprovanteStep } from '../TransferComprovanteStep';

// Sem JSX nas fábricas: o React Compiler injetaria o cache `_c`, que o jest.mock recusa.
jest.mock('@/components', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    const casca = (props: { children?: unknown }) => createElement(View, null, props.children);
    const button = (props: { title: string; disabled?: boolean; onPress?: () => unknown }) => {
        mockButtons[props.title] = props;
        return null;
    };
    return { ActivityIndicator: () => null, Box: casca, Button: button, Input: () => null, Text: casca, TouchableOpacityBox: casca };
});
let mockButtons: Record<string, { disabled?: boolean; onPress?: () => unknown }> = {};
jest.mock('@/components/DocumentCollectionForm', () => ({ DocumentCollectionForm: () => null }));
// O modal do motivo aparece aberto: o que importa aqui é a lista de motivos que ele mostra.
jest.mock('@/components/Modal/Modal', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    return { __esModule: true, default: (props: { children?: unknown }) => createElement(View, null, props.children) };
});
jest.mock('@/components/SignatureCanvas', () => ({ SignatureCanvas: () => null }));
jest.mock('@/components/MultiPhotoPicker', () => ({ MultiPhotoPicker: () => null }));
jest.mock('expo-router', () => ({ router: { replace: jest.fn() } }));
const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));
const mockLoadMirror = jest.fn();
jest.mock('@/services/storage/occurrenceReasonsStorage', () => ({
    loadOccurrenceReasonsMirror: (...a: unknown[]) => mockLoadMirror(...a),
    saveOccurrenceReasonsMirror: jest.fn(),
}));
const mockFindAllActive = jest.fn();
jest.mock('@/domain/agility/order-occurrence-reason/orderOccurrenceReasonService', () => ({
    orderOccurrenceReasonService: { findAllActive: (...a: unknown[]) => mockFindAllActive(...a) },
}));
const mockHandoff = jest.fn();
jest.mock('@/domain/agility/routing/useCase/useRoutingHandoff', () => ({ useRoutingHandoff: () => ({ handoff: mockHandoff }) }));
const mockUploadPhotos = jest.fn();
const mockUploadSignature = jest.fn();
jest.mock('@/domain/agility/service/serviceUploadUtils', () => ({
    uploadBase64Signature: (...a: unknown[]) => mockUploadSignature(...a),
    uploadMultipleServicePhotos: (...a: unknown[]) => mockUploadPhotos(...a),
}));
const mockMe = {
    companyFeatures: {
        completionRequirements: {
            delivery: { recipientType: 'OPTIONAL', recipientIdentity: 'OPTIONAL', signature: 'OPTIONAL', photos: { mode: 'OPTIONAL', min: 1 } },
        },
    },
};
jest.mock('@/domain/agility/driver/useCase', () => ({ useGetMe: () => ({ me: mockMe }) }));
jest.mock('../TransferOrderList', () => ({ TransferOrderList: () => null }));
jest.mock('../../_context/RotaContext', () => ({ useRota: () => ({ paradas: [{ serviceId: 'p1', pedidos: [{ id: 'p1', notaFiscal: '1' }] }] }) }));
jest.mock('../../parada/[pid]/_hooks/useStampedCapture', () => ({
    useStampedCapture: () => ({ enabled: false, processCapture: undefined, canvas: null }),
}));

const ERRO_DE_REDE = { success: false, error: { message: 'Sem conexão', code: 'AU-000' } };

afterEach(() => {
    onlineManager.setOnline(true);
    jest.clearAllMocks();
});

it('offline e sem cache: os motivos do espelho aparecem', async () => {
    onlineManager.setOnline(false);
    mockFindAllActive.mockRejectedValue(ERRO_DE_REDE);
    mockLoadMirror.mockResolvedValue([{ id: 't9', name: 'Avaria na carga', code: 'AV', context: 'TRANSFER' }]);
    const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(
            <QueryClientProvider client={queryClient}>
                <TransferComprovanteStep routingId="r1" onBack={jest.fn()} onDone={jest.fn()} />
            </QueryClientProvider>,
        );
    });
    for (let i = 0; i < 5; i++) {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 0));
        });
    }

    expect(mockLoadMirror).toHaveBeenCalledWith('TRANSFER');
    expect(JSON.stringify(tree.toJSON())).toContain('Avaria na carga');
    act(() => tree.unmount());
    queryClient.clear();
});
