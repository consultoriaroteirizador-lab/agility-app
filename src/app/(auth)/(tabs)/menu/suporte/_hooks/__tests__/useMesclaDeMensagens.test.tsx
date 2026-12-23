/**
 * Quando a mescla recalcula: não a cada render, e sim quando muda a entrada (REST, socket) ou o
 * `getMergedMessages` do `ChatProvider`, que é recriado quando as bolhas otimistas mudam.
 */
import React from 'react';

import TestRenderer, { act } from 'react-test-renderer';

import type { ChatMessage } from '@/domain/agility/chat';

import { useMesclaDeMensagens } from '../useMesclaDeMensagens';

type Props = Parameters<typeof useMesclaDeMensagens>[0];

const saidas: unknown[] = [];
function Sonda(props: Props) {
    saidas.push(useMesclaDeMensagens(props));
    return null;
}

const msg = (id: string, content: string): ChatMessage =>
    ({ id, chatId: 'chat-1', senderId: 'op-1', senderType: 'SUPPORT', content, createdAt: '2026-12-23T10:00:00.000Z' }) as ChatMessage;

const mesclaCom = (otimistas: ChatMessage[]) =>
    jest.fn((_chatId: string, server: ChatMessage[]) => [...server, ...otimistas]);

const API = [{ id: 'm1', chatId: 'chat-1', senderId: 'op-1', senderType: 'SUPPORT', content: 'oi', createdAt: '2026-12-23T09:00:00.000Z' }] as never;
const WS: ChatMessage[] = [];

let tree: TestRenderer.ReactTestRenderer;
function render(props: Props) {
    act(() => {
        if (tree) tree.update(<Sonda {...props} />);
        else tree = TestRenderer.create(<Sonda {...props} />);
    });
}

beforeEach(() => {
    saidas.length = 0;
    tree = undefined as never;
});
afterEach(() => act(() => tree?.unmount()));

describe('useMesclaDeMensagens', () => {
    it('mesmas entradas: não recalcula a mescla no re-render', () => {
        const getMergedMessages = mesclaCom([]);
        const props = { chatId: 'chat-1', messagesFromAPI: API, wsMessages: WS, getMergedMessages };
        render(props);
        render({ ...props });
        expect(getMergedMessages).toHaveBeenCalledTimes(1);
        expect(saidas[1]).toBe(saidas[0]);
    });

    it('bolha otimista nova (o provider recria o `getMergedMessages`): recalcula e mostra a bolha', () => {
        const props = { chatId: 'chat-1', messagesFromAPI: API, wsMessages: WS, getMergedMessages: mesclaCom([]) };
        render(props);
        const comBolha = mesclaCom([msg('temp-1', 'enviando')]);
        render({ ...props, getMergedMessages: comBolha });
        expect(comBolha).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(saidas[1])).toContain('enviando');
    });
});
