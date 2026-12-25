/**
 * Popup de oferta: aceitar precisa do servidor na hora. Sem rede avisa e não chama a API; a oferta fica no popup
 * (Task 11). Com rede, o aceite vai como `POST /routings/:id/accept` e a recusa do servidor vira a frase certa.
 *
 * Camada HTTP (ver `test/README.md`): `useFindOneDriver`, `useFindBroadcastingRoutings`, `useAcceptRouting`, os
 * services, as APIs e os interceptors são os reais; o servidor é o `setupFakeApi`. Continuam mockados a casca visual
 * (`@/components`), o router, o toast, a sessão (`useAuthCredentialsService`, que lê o cofre do aparelho) e o GPS.
 */
import React from 'react';
import { Modal } from 'react-native';

import { onlineManager } from '@tanstack/react-query';
import { router } from 'expo-router';
import { act, type ReactTestInstance } from 'react-test-renderer';

import { Toast } from '@/components/Toast/Toast';
import { OFERTA_INDISPONIVEL, SEM_TRANSMITIR } from '@/services/offer/acceptOfferError';
import { fail, ok, setupFakeApi } from '@test/http/fakeApi';
import { flush, renderWithProviders } from '@test/render';

import { OfferAlertProvider } from '../OfferAlertProvider';

// Sem JSX nas fábricas: o React Compiler injetaria o cache `_c`, que o jest.mock recusa.
let mockButtons: Record<string, { onPress?: () => unknown }> = {};
jest.mock('@/components', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    const casca = (props: { children?: unknown }) => createElement(View, null, props.children);
    const button = (props: { title: string; onPress?: () => unknown }) => {
        mockButtons[props.title] = props;
        return null;
    };
    return { Box: casca, Button: button, Text: casca, TextButton: button };
});
jest.mock('@/components/Toast/Toast', () => ({ Toast: () => null }));
const mockRequestCurrentPosition = jest.fn(async () => undefined);
jest.mock('@/services/location/backgroundLocationService', () => ({
    requestCurrentPosition: () => mockRequestCurrentPosition(),
}));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/hooks', () => ({ useAppSafeArea: () => ({ bottom: 0, top: 0 }) }));
const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));
jest.mock('@/services/authCredentials/useAuthCredentialsService', () => ({
    useAuthCredentialsService: () => ({ userAuth: { driverId: 'd1' } }),
}));
jest.mock('@/app/(auth)/(tabs)/rotas-detalhadas/[id]/parada/[pid]/_hooks/useUserLocation', () => ({
    useUserLocation: () => ({ userLocation: null }),
}));

const OFERTA = { id: 'o1', code: 'R-1', offerExpiresAt: null, totalServices: 3, totalValue: 100 };
const ACEITE = '/routings/:id/accept';
const DIVULGADAS = '/routings/broadcasting';

// findByType(Modal) não compila: duas cópias divergentes de @types/react (ver ChatInput.test.tsx).
const ModalType = Modal as unknown as Parameters<ReactTestInstance['findByType']>[0];
const http = setupFakeApi();

beforeEach(() => {
    mockButtons = {};
    http.on('GET', '/drivers/:id', ok({ id: 'd1', isAvailable: true }));
    http.on('GET', DIVULGADAS, ok([OFERTA]));
});

afterEach(() => {
    onlineManager.setOnline(true);
    jest.clearAllMocks();
});

async function abrirPopup() {
    const r = await renderWithProviders(<OfferAlertProvider>{null}</OfferAlertProvider>);
    await flush();
    expect(mockButtons.Aceitar).toBeDefined();
    return r;
}

async function aceitar() {
    await act(async () => {
        await mockButtons.Aceitar.onPress?.();
    });
    await flush();
}

it('offline: "Aceitar" avisa "Disponível só com internet." e não chama a API', async () => {
    await abrirPopup();
    onlineManager.setOnline(false);

    await aceitar();

    expect(http.callsTo('POST', ACEITE)).toEqual([]);
    expect(mockShowToast).toHaveBeenCalledWith({ message: 'Disponível só com internet.', type: 'error' });
});

it('online: o aceite vai como POST /routings/o1/accept, avisa e leva para a home', async () => {
    http.on('POST', ACEITE, ok({ ...OFERTA, status: 'ASSIGNED' }));
    await abrirPopup();

    await aceitar();

    expect(http.callsTo('POST', ACEITE).map((c) => c.path)).toEqual(['/routings/o1/accept']);
    // Sem GPS as coordenadas ficam `undefined` e não vão no JSON; o valor esperado está desligado (ENVIA_VALOR_ESPERADO).
    expect(http.lastCall('POST', ACEITE)?.body).toEqual({});
    expect(mockShowToast).toHaveBeenCalledWith({ message: 'Rota aceita com sucesso', type: 'success' });
    expect(router.push).toHaveBeenCalledWith('/(auth)/(tabs)');
});

it('online, oferta já tomada (409 OFFER_NOT_AVAILABLE): frase amigável pelo código e a lista de ofertas recarrega', async () => {
    http.on('POST', ACEITE, fail(409, 'OFFER_NOT_AVAILABLE', 'Routing o1 is not BROADCASTING'));
    await abrirPopup();
    const buscasAntes = http.callsTo('GET', DIVULGADAS).length;

    await aceitar();

    expect(mockShowToast).toHaveBeenCalledWith({ message: OFERTA_INDISPONIVEL, type: 'error' });
    expect(router.push).not.toHaveBeenCalled();
    expect(http.callsTo('GET', DIVULGADAS).length).toBeGreaterThan(buscasAntes);
});

it('online, motorista sem transmitir (400 DRIVER_NOT_TRANSMITTING): orienta, envia a posição na hora e a oferta fica no popup', async () => {
    http.on('POST', ACEITE, fail(400, 'DRIVER_NOT_TRANSMITTING', 'texto do servidor'));
    const { root } = (await abrirPopup()).tree;

    await aceitar();

    expect(mockShowToast).toHaveBeenCalledWith({ message: SEM_TRANSMITIR, type: 'error', position: 'top' });
    expect(mockRequestCurrentPosition).toHaveBeenCalledTimes(1);

    const popup = root.findByType(ModalType);
    expect(popup.props.visible).toBe(true);
    // O <Toast /> da raiz fica atrás do Modal nativo: sem um dentro dele, a orientação não aparece.
    expect(popup.findAllByType(Toast)).toHaveLength(1);

    // A oferta continua no popup: a segunda tentativa, já transmitindo, aceita.
    http.on('POST', ACEITE, ok({ ...OFERTA, status: 'ASSIGNED' }));
    await aceitar();
    expect(mockShowToast).toHaveBeenLastCalledWith({ message: 'Rota aceita com sucesso', type: 'success' });
    expect(root.findByType(ModalType).props.visible).toBe(false);
});

it('online, recusado por outro motivo: não pede a posição e a oferta sai do popup', async () => {
    // A lista já não traz a oferta: sem isto a releitura a devolveria ao popup.
    http.on('POST', ACEITE, fail(400, 'BAD_REQUEST', 'Sua CNH está vencida.'));
    const { root } = (await abrirPopup()).tree;
    http.on('GET', DIVULGADAS, ok([]));

    await aceitar();
    expect(mockRequestCurrentPosition).not.toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith({ message: 'Sua CNH está vencida.', type: 'error' });
    expect(root.findByType(ModalType).props.visible).toBe(false);
});
