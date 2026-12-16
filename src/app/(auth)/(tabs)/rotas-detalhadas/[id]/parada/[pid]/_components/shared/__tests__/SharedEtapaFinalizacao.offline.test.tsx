/**
 * Task 11: sem internet o aparelho só confere a forma do código de entrega. Com a conferência offline ligada e
 * 5 dígitos que não fecham, a dica diz "Código inválido, confira com o cliente."; online a frase é a de sempre.
 */
import React from 'react';

import { onlineManager } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

// Sem JSX nas fábricas: o React Compiler injetaria o cache `_c`, que o jest.mock recusa.
jest.mock('@/components', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Text, View } = require('react-native');
    const casca = (props: { children?: unknown; title?: unknown }) => createElement(View, null, props.title, props.children);
    return {
        Box: casca,
        Button: () => null,
        ScreenBase: (props: { children?: unknown }) => createElement(View, null, props.children),
        Text: (props: { children?: unknown }) => createElement(Text, null, props.children),
        TouchableOpacityBox: casca,
    };
});
jest.mock('@/components/Button/ButtonBack', () => ({ ButtonBack: () => null }));
jest.mock('@/components/Modal/Modal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/SignatureCanvas', () => ({ SignatureCanvas: () => null }));
jest.mock('@/theme', () => ({ measure: new Proxy({}, { get: () => 20 }) }));
jest.mock('@/domain/agility/wallet/useCase/useWithdrawalAllowance', () => ({ useCashReturnDueDays: () => null }));
jest.mock('../../../_hooks/useServiceCompletion', () => ({
    useServiceCompletion: () => ({ handleFinalizar: jest.fn(), isCompleting: false, canFinalize: true, missing: [], blockMessage: null }),
}));

let mockDeliveryCode = '';
// eslint-disable-next-line @typescript-eslint/no-require-imports
const mockRequirements = require('@/domain/agility/company/completionRequirements').resolveCompletionRequirements(undefined);
const mockAllowOfflineCheck = { value: true };
jest.mock('../../../_context/ParadaContext', () => ({
    useParada: () => ({
        checklist: { documento: true, foto: true, signature: true },
        updateChecklist: jest.fn(),
        showSignature: false,
        setShowSignature: jest.fn(),
        recipient: { tipo: 'cliente', nome: 'Fulano' },
        signature: null,
        photos: [],
        setSignature: jest.fn(),
        setPhotos: jest.fn(),
        setEtapa: jest.fn(),
        setDelivered: jest.fn(),
        updateRecipient: jest.fn(),
        service: {
            id: 'svc-1',
            serviceType: 'DELIVERY',
            confirmationCode: {
                requirePickupCode: false,
                requireDeliveryCode: true,
                allowCodeBypass: true,
                allowOfflineCheck: mockAllowOfflineCheck.value,
            },
        },
        showPaymentModal: false,
        setShowPaymentModal: jest.fn(),
        paymentAmount: '',
        setPaymentAmount: jest.fn(),
        paymentMethod: null,
        setPaymentMethod: jest.fn(),
        deliveryCode: mockDeliveryCode,
        setDeliveryCode: jest.fn(),
        bypassReasonCode: '',
        setBypassReasonCode: jest.fn(),
        bypassReasonText: '',
        setBypassReasonText: jest.fn(),
        completionRequirements: mockRequirements,
    }),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { SharedEtapaFinalizacao } = require('../SharedEtapaFinalizacao');

const INVALIDO = '* Código inválido, confira com o cliente.';
const INFORME = '* Informe o código de entrega ou o motivo antes de finalizar';

function textos(tree: TestRenderer.ReactTestRenderer): string[] {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Text } = require('react-native');
    return tree.root.findAllByType(Text).map((t) => [].concat(t.props.children).join(''));
}

function render(): TestRenderer.ReactTestRenderer {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
        tree = TestRenderer.create(<SharedEtapaFinalizacao serviceType="entrega" />);
    });
    return tree;
}

let logSpy: jest.SpyInstance;
beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    mockAllowOfflineCheck.value = true;
});
afterEach(() => {
    act(() => onlineManager.setOnline(true));
    logSpy.mockRestore();
});

it('sem internet, conferência offline ligada e 5 dígitos que não fecham: "Código inválido, confira com o cliente."', () => {
    onlineManager.setOnline(false);
    mockDeliveryCode = '57241';

    const tree = render();

    expect(textos(tree)).toContain(INVALIDO);
    expect(textos(tree)).not.toContain(INFORME);
});

it('online, o mesmo código: a frase de sempre', () => {
    mockDeliveryCode = '57241';

    const tree = render();

    expect(textos(tree)).toContain(INFORME);
    expect(textos(tree)).not.toContain(INVALIDO);
});

it('a rede cai com a tela aberta: a dica troca sem precisar sair da tela', () => {
    mockDeliveryCode = '57241';
    const tree = render();
    expect(textos(tree)).toContain(INFORME);

    act(() => onlineManager.setOnline(false));

    expect(textos(tree)).toContain(INVALIDO);
});

it('sem internet com a conferência offline desligada, ou código incompleto: a frase de sempre', () => {
    onlineManager.setOnline(false);
    mockDeliveryCode = '572';
    expect(textos(render())).toContain(INFORME);

    mockDeliveryCode = '57241';
    mockAllowOfflineCheck.value = false;
    expect(textos(render())).toContain(INFORME);
});
