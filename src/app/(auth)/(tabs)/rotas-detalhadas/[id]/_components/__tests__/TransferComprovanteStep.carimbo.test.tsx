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
    const button = (props: { title: string; disabled?: boolean }) => {
        mockButtons[props.title] = props;
        return null;
    };
    return { ActivityIndicator: () => null, Box: casca, Button: button, Input: () => null, Text: casca, TouchableOpacityBox: casca };
});
let mockButtons: Record<string, { disabled?: boolean }> = {};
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
// Entrega toda opcional: o submit fica habilitado sem nada preenchido, e o teste
// da trava enxerga só o efeito do carimbo.
const mockMe = {
    companyFeatures: {
        completionRequirements: {
            delivery: {
                recipientType: 'OPTIONAL',
                recipientIdentity: 'OPTIONAL',
                signature: 'OPTIONAL',
                photos: { mode: 'OPTIONAL', min: 1 },
            },
        },
    },
};
jest.mock('@/domain/agility/driver/useCase', () => ({ useGetMe: () => ({ me: mockMe }) }));
jest.mock('../TransferOrderList', () => ({ TransferOrderList: () => null }));

const mockParadas = [
    { serviceId: 'p1', pedidos: [{ id: 'p1', notaFiscal: '111' }, { id: 'p1b', notaFiscal: '222' }] },
    { serviceId: 'p2', pedidos: [{ id: 'p2', notaFiscal: null }] },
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
                { id: 'p1', notaFiscal: '111' },
                { id: 'p1b', notaFiscal: '222' },
                { id: 'p2', notaFiscal: null },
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

    it('enquanto a foto é carimbada, "Registrar entrega da carga" e "Voltar" ficam travados; depois voltam', () => {
        mockStampEnabled = true;
        mockButtons = {};
        const { props } = render();
        expect(mockButtons['Registrar entrega da carga'].disabled).toBe(false);
        expect(mockButtons['Voltar'].disabled).toBeFalsy();

        const onBusyChange = props!.onBusyChange as (busy: boolean) => void;
        act(() => onBusyChange(true));
        expect(mockButtons['Registrar entrega da carga'].disabled).toBe(true);
        expect(mockButtons['Voltar'].disabled).toBe(true);

        act(() => onBusyChange(false));
        expect(mockButtons['Registrar entrega da carga'].disabled).toBe(false);
        expect(mockButtons['Voltar'].disabled).toBeFalsy();
    });
});
