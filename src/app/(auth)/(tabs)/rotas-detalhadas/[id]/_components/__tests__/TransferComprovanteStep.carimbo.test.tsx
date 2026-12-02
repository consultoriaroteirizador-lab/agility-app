import React from 'react';

import TestRenderer, { act } from 'react-test-renderer';

import { TransferComprovanteStep } from '../TransferComprovanteStep';

// Só interessa o que chega ao picker e se o canvas está montado: o resto vira casca.
// Sem JSX nas fábricas: o React Compiler injetaria o cache `_c`, que o jest.mock recusa.
jest.mock('@/components', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    const casca = (props: { children?: unknown }) => createElement(View, null, props.children);
    return { ActivityIndicator: () => null, Box: casca, Button: () => null, Input: () => null, Text: casca, TouchableOpacityBox: casca };
});
jest.mock('@/components/DocumentCollectionForm', () => ({ DocumentCollectionForm: () => null }));
jest.mock('@/components/Modal/Modal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/SignatureCanvas', () => ({ SignatureCanvas: () => null }));
jest.mock('expo-router', () => ({ router: { replace: jest.fn() } }));
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: jest.fn() }) }));
jest.mock('@/services/storage/occurrenceReasonsStorage', () => ({ loadOccurrenceReasonsMirror: jest.fn() }));
jest.mock('@/domain/agility/order-occurrence-reason/useCase', () => ({
    useFindOccurrenceReasons: () => ({ reasons: [], isLoading: false, isError: false }),
}));
jest.mock('@/domain/agility/routing/useCase/useRoutingHandoff', () => ({ useRoutingHandoff: () => ({ handoff: jest.fn() }) }));
jest.mock('@/domain/agility/service/serviceUploadUtils', () => ({
    uploadBase64Signature: jest.fn(),
    uploadMultipleServicePhotos: jest.fn(),
}));
jest.mock('@/domain/agility/driver/useCase', () => ({ useGetMe: () => ({ me: null }) }));
jest.mock('../TransferOrderList', () => ({ TransferOrderList: () => null }));

const mockParadas = [
    { serviceId: 'p1', pedidos: [{ id: 'p1', invoicing: '111' }, { id: 'p1b', invoicing: '222' }] },
    { serviceId: 'p2', pedidos: [{ id: 'p2', invoicing: null }] },
];
jest.mock('../../_context/RotaContext', () => ({ useRota: () => ({ paradas: mockParadas }) }));

let mockPickerProps: Record<string, unknown> | null = null;
jest.mock('@/components/MultiPhotoPicker', () => ({
    MultiPhotoPicker: (props: Record<string, unknown>) => {
        mockPickerProps = props;
        return null;
    },
}));

const mockProcessCapture = jest.fn();
let mockStampEnabled = false;
const mockUseStampedCapture = jest.fn();
jest.mock('../../parada/[pid]/_hooks/useStampedCapture', () => ({
    useStampedCapture: (...args: unknown[]) => {
        mockUseStampedCapture(...args);
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { createElement } = require('react');
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { View } = require('react-native');
        return mockStampEnabled
            ? { enabled: true, processCapture: mockProcessCapture, canvas: createElement(View, { testID: 'canvas-carimbo' }) }
            : { enabled: false, processCapture: undefined, canvas: null };
    },
}));

function render() {
    mockPickerProps = null;
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(<TransferComprovanteStep routingId="r1" onBack={jest.fn()} onDone={jest.fn()} />);
    });
    return { props: mockPickerProps as Record<string, unknown> | null, tree };
}

describe('TransferComprovanteStep — carimbo', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('stamp ligado (bucket entrega): só câmera, processCapture, canvas montado e NFs do lote', () => {
        mockStampEnabled = true;
        const { props, tree } = render();

        expect(props).not.toBeNull();
        expect(props!.allowGallery).toBe(false);
        expect(props!.processCapture).toBe(mockProcessCapture);
        expect(tree.root.findAll((n) => n.props.testID === 'canvas-carimbo').length).toBeGreaterThan(0);
        expect(mockUseStampedCapture).toHaveBeenCalledWith(
            'entrega',
            [
                { id: 'p1', invoicing: '111' },
                { id: 'p1b', invoicing: '222' },
                { id: 'p2', invoicing: null },
            ],
            'p1',
        );
    });

    it('stamp desligado: galeria no padrão e sem processCapture', () => {
        mockStampEnabled = false;
        const { props } = render();
        expect(props).not.toBeNull();
        expect(props!.allowGallery).not.toBe(false);
        expect(props!.processCapture).toBeUndefined();
    });
});
