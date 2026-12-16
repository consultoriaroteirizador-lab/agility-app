import React from 'react';
import { TextInput } from 'react-native';

import { ThemeProvider } from '@shopify/restyle';
import TestRenderer, { act } from 'react-test-renderer';

import { theme } from '@/theme';

import { PickupCodeCard } from '../PickupCodeCard';

jest.mock('react-native-webview', () => ({ WebView: () => null }));
jest.mock('@react-native-async-storage/async-storage', () =>
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('react-native-background-geolocation', () => ({
    __esModule: true,
    default: { ready: jest.fn(), onLocation: jest.fn(), removeListeners: jest.fn() },
}));
jest.mock('@/components/Icon/LocalIcon', () => ({ LocalIcon: () => null }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

const mockSetPickupCode = jest.fn();
jest.mock('../../../_context/ParadaContext', () => ({
    useParada: () => ({
        pickupCode: '',
        setPickupCode: mockSetPickupCode,
        pickupBypassReasonCode: null,
        setPickupBypassReasonCode: jest.fn(),
        pickupBypassReasonText: '',
        setPickupBypassReasonText: jest.fn(),
    }),
}));

function input() {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(
            <ThemeProvider theme={theme}>
                <PickupCodeCard allowBypass={false} />
            </ThemeProvider>,
        );
    });
    return tree.root.findAll((n) => (n.type as unknown) === TextInput)[0];
}

describe('PickupCodeCard', () => {
    beforeEach(() => mockSetPickupCode.mockClear());

    it('aceita até 5 dígitos (código novo com verificador)', () => {
        const field = input();
        expect(field.props.maxLength).toBe(5);
        act(() => field.props.onChangeText('57244'));
        expect(mockSetPickupCode).toHaveBeenLastCalledWith('57244');
    });

    it('continua aceitando 4 dígitos (legado), tira não-dígitos e corta no 5º', () => {
        const field = input();
        act(() => field.props.onChangeText('12a34'));
        expect(mockSetPickupCode).toHaveBeenLastCalledWith('1234');
        act(() => field.props.onChangeText('123456'));
        expect(mockSetPickupCode).toHaveBeenLastCalledWith('12345');
    });
});
