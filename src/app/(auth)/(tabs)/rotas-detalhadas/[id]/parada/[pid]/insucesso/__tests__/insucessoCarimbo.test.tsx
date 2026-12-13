/**
 * Trava do insucesso enquanto a foto é carimbada (GPS de até 5 s + desenho):
 * a câmera vira spinner e o "Registrar insucesso" fica desabilitado — senão o
 * motorista registra a ocorrência antes de a foto entrar na lista.
 */
import React from 'react';

import * as ImagePicker from 'expo-image-picker';
import TestRenderer, { act } from 'react-test-renderer';

// Sem JSX nas fábricas: o React Compiler injetaria o cache `_c`, que o jest.mock recusa.
let mockButtons: Record<string, { disabled?: boolean; onPress?: () => void }> = {};
jest.mock('@/components', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    const casca = (props: { children?: unknown; title?: unknown }) => createElement(View, null, props.title, props.children);
    return {
        ActivityIndicator: () => createElement(View, { testID: 'spinner' }),
        Box: casca,
        Button: (props: { title: string; disabled?: boolean; onPress?: () => void }) => {
            mockButtons[props.title] = props;
            return null;
        },
        Input: () => null,
        ScreenBase: casca,
        ServiceFlowTheme: casca,
        Text: casca,
        TouchableOpacityBox: (props: Record<string, unknown>) => createElement(View, props),
    };
});
jest.mock('@/components/Button/ButtonBack', () => ({ ButtonBack: () => null }));
jest.mock('expo-image-picker', () => ({
    MediaTypeOptions: { Images: 'Images' },
    requestCameraPermissionsAsync: jest.fn(),
    requestMediaLibraryPermissionsAsync: jest.fn(),
    launchCameraAsync: jest.fn(),
    launchImageLibraryAsync: jest.fn(),
}));
jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({ id: 'rota-1', pid: 'svc-1' }) }));
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: jest.fn() }) }));
jest.mock('@/services/storage/occurrenceReasonsStorage', () => ({ loadOccurrenceReasonsMirror: jest.fn() }));
jest.mock('@/services/storage/paradaDraftStorage', () => ({ clearParadaDraft: jest.fn() }));
jest.mock('@/domain/agility/service/serviceService', () => ({ serviceService: {} }));
jest.mock('@/domain/agility/order-occurrence-reason/useCase', () => ({
    useFindOccurrenceReasons: () => ({ reasons: [{ id: 'm1', name: 'Cliente ausente' }], isLoading: false, isError: false }),
}));
jest.mock('@/domain/agility/service/useCase', () => ({
    useFindOneService: () => ({ service: { id: 'svc-1', serviceType: 'DELIVERY' }, isLoading: false }),
    useFindServicesByRoutingId: () => ({ services: [] }),
    useGetServiceDraft: () => ({ draft: null }),
    useRegisterOccurrence: () => ({ registerOccurrence: jest.fn(), isLoading: false }),
}));
jest.mock('../../../../_utils', () => ({ resolvePedidosDaParada: () => [] }));
jest.mock('@/services/location/getCurrentCoords', () => ({ getCurrentCoords: jest.fn() }));
jest.mock('../../_hooks/useDestinoAposNota', () => ({ useDestinoAposNota: () => jest.fn() }));
jest.mock('../../_utils/paradaDraftCleanup', () => ({ clearParadaDraftEverywhere: jest.fn() }));

const mockAddPhotos = jest.fn();
jest.mock('../../_hooks/useInsucessoDraft', () => ({
    useInsucessoDraft: () => ({
        selectedReason: 'm1',
        setSelectedReason: jest.fn(),
        notes: '',
        setNotes: jest.fn(),
        photos: [],
        addPhotos: mockAddPhotos,
        removePhoto: jest.fn(),
        retryPhotoUpload: jest.fn(),
        clearDraft: jest.fn(),
        getUploadedPhotoUrls: () => [],
    }),
}));

let mockLiberar: (a: unknown) => void = () => {};
const mockProcessCapture = jest.fn(() => new Promise((r) => { mockLiberar = r; }));
jest.mock('../../_hooks/useStampedCapture', () => ({
    stampFlowFor: () => 'entrega',
    useStampedCapture: () => ({ enabled: true, processCapture: mockProcessCapture, canvas: null }),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const FalhaScreen = require('../index').default;

const ORIGINAL = { uri: 'file://camera.jpg', width: 3000, height: 4000 };
const CARIMBADA = { uri: 'file://carimbada.jpg', width: 768, height: 1024 };

it('enquanto carimba: câmera em spinner e submit desabilitado; depois a foto carimbada entra e o submit volta', async () => {
    (ImagePicker.requestCameraPermissionsAsync as jest.Mock).mockResolvedValue({ status: 'granted' });
    (ImagePicker.requestMediaLibraryPermissionsAsync as jest.Mock).mockResolvedValue({ status: 'granted' });
    (ImagePicker.launchCameraAsync as jest.Mock).mockResolvedValue({ canceled: false, assets: [ORIGINAL] });
    mockButtons = {};

    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
        tree = TestRenderer.create(<FalhaScreen />);
    });
    const camera = () => tree.root.findAll((n) => n.props.testID === 'insucesso-camera')[0];
    expect(mockButtons['Registrar insucesso'].disabled).toBe(false);

    await act(async () => {
        void camera().props.onPress();
    });

    expect(mockProcessCapture).toHaveBeenCalledWith(ORIGINAL);
    expect(mockAddPhotos).not.toHaveBeenCalled();
    expect(mockButtons['Registrar insucesso'].disabled).toBe(true);
    expect(camera().props.disabled).toBe(true);
    expect(camera().findAll((n) => n.props.testID === 'spinner').length).toBeGreaterThan(0);

    await act(async () => {
        mockLiberar(CARIMBADA);
    });

    expect(mockAddPhotos).toHaveBeenCalledWith([CARIMBADA]);
    expect(mockButtons['Registrar insucesso'].disabled).toBe(false);
    expect(camera().props.disabled).toBeFalsy();
    act(() => tree.unmount());
    // A tela inteira com o cache do Jest frio passa dos 5 s padrão só no primeiro render.
}, 30000);
