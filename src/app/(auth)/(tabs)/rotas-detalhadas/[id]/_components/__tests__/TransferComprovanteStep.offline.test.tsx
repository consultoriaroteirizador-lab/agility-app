/** Task 11: a entrega da carga no CD (handoff) precisa do servidor na hora: sem rede avisa e não chama nada. */
import React from 'react';

import { onlineManager } from '@tanstack/react-query';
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
jest.mock('@/components/Modal/Modal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/SignatureCanvas', () => ({ SignatureCanvas: () => null }));
jest.mock('@/components/MultiPhotoPicker', () => ({ MultiPhotoPicker: () => null }));
jest.mock('expo-router', () => ({ router: { replace: jest.fn() } }));
const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));
jest.mock('@/services/storage/occurrenceReasonsStorage', () => ({ loadOccurrenceReasonsMirror: jest.fn() }));
jest.mock('@/domain/agility/order-occurrence-reason/useCase', () => ({
    useFindOccurrenceReasons: () => ({ reasons: [], isLoading: false, isError: false }),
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

afterEach(() => {
    onlineManager.setOnline(true);
    jest.clearAllMocks();
});

it('offline: "Registrar entrega da carga" avisa "Disponível só com internet." e não chama o handoff', async () => {
    mockButtons = {};
    act(() => {
        TestRenderer.create(<TransferComprovanteStep routingId="r1" onBack={jest.fn()} onDone={jest.fn()} />);
    });
    onlineManager.setOnline(false);

    await act(async () => {
        await mockButtons['Registrar entrega da carga'].onPress?.();
    });

    expect(mockHandoff).not.toHaveBeenCalled();
    expect(mockUploadPhotos).not.toHaveBeenCalled();
    expect(mockUploadSignature).not.toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith({ message: 'Disponível só com internet.', type: 'error' });
    expect(mockButtons['Registrar entrega da carga'].disabled).toBe(false);
});

it('online: segue para o handoff (controle)', async () => {
    mockButtons = {};
    act(() => {
        TestRenderer.create(<TransferComprovanteStep routingId="r1" onBack={jest.fn()} onDone={jest.fn()} />);
    });

    await act(async () => {
        await mockButtons['Registrar entrega da carga'].onPress?.();
    });

    expect(mockHandoff).toHaveBeenCalled();
});
