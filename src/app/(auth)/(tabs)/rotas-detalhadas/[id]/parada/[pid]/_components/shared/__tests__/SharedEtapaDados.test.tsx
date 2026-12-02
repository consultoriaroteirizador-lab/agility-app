import React from 'react';

import TestRenderer, { act } from 'react-test-renderer';

import { DEFAULT_FLOW_REQUIREMENTS as mockDefaultFlow } from '@/domain/agility/company/completionRequirements';

import { SharedEtapaDados } from '../SharedEtapaDados';

// O teste só lê as props do picker: o resto da tela vira casca. Sem JSX na
// fábrica: o React Compiler injetaria o cache `_c`, que o jest.mock recusa.
jest.mock('@/components', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    const casca = (props: { children?: unknown; title?: unknown }) => createElement(View, null, props.title, props.children);
    return { Box: casca, Button: () => null, Input: () => null, ScreenBase: casca, Text: casca };
});
jest.mock('@/components/Button/ButtonBack', () => ({ ButtonBack: () => null }));
jest.mock('@/components/DocumentCollectionForm', () => ({ DocumentCollectionForm: () => null }));
jest.mock('@/components/Modal/Modal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/SignatureCanvas', () => ({ SignatureCanvas: () => null }));
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: jest.fn() }) }));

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
jest.mock('../../../_hooks/useStampedCapture', () => ({
    useStampedCapture: (...args: unknown[]) => {
        mockUseStampedCapture(...args);
        return mockStampEnabled
            ? { enabled: true, processCapture: mockProcessCapture, canvas: null }
            : { enabled: false, processCapture: undefined, canvas: null };
    },
}));

const mockPedidos = [{ id: 'a', invoicing: '123' }];
jest.mock('../../../_context/ParadaContext', () => ({
    useParada: () => ({
        recipient: null,
        updateRecipient: jest.fn(),
        observation: '',
        setObservation: jest.fn(),
        signature: null,
        photos: [],
        uploadProgress: undefined,
        showSignature: false,
        setShowSignature: jest.fn(),
        setEtapa: jest.fn(),
        setDelivered: jest.fn(),
        setSignature: jest.fn(),
        setPhotos: jest.fn(),
        completionRequirements: {
            delivery: mockDefaultFlow,
            pickup: mockDefaultFlow,
            service: mockDefaultFlow,
        },
        hasFormGroups: false,
        pedidosDaParada: mockPedidos,
        serviceId: 'svc-1',
    }),
}));

function render() {
    mockPickerProps = null;
    act(() => {
        TestRenderer.create(<SharedEtapaDados serviceType="entrega" />);
    });
    return mockPickerProps as Record<string, unknown> | null;
}

describe('SharedEtapaDados — carimbo', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('stamp ligado: picker só com câmera e com processCapture', () => {
        mockStampEnabled = true;
        const props = render();
        expect(props).not.toBeNull();
        expect(props!.allowGallery).toBe(false);
        expect(props!.processCapture).toBe(mockProcessCapture);
        expect(mockUseStampedCapture).toHaveBeenCalledWith('entrega', mockPedidos, 'svc-1');
    });

    it('stamp desligado: galeria no padrão e sem processCapture', () => {
        mockStampEnabled = false;
        const props = render();
        expect(props).not.toBeNull();
        expect(props!.allowGallery).not.toBe(false);
        expect(props!.processCapture).toBeUndefined();
    });
});
