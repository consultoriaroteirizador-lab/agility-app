/**
 * Caracterização da conversa de suporte (suporte/[id].tsx), escrita antes de quebrar a tela em hooks
 * e componentes: lista e separador de data, envio de texto e de anexo com a bolha otimista, mescla da
 * otimista com a mensagem do servidor, mensagens do socket, histórico, encerramento e estados vazios.
 * Store, ChatProvider, mescla e fila de envio são os de verdade; só a rede e o socket são falsos.
 */
import React from 'react';
import { Text as RNText } from 'react-native';

import { ThemeProvider } from '@shopify/restyle';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { ChatProvider, useChatStore } from '@/domain/agility/chat';
import { chatMessagesKey } from '@/domain/agility/chat/useCase/messagesCache';
import { theme } from '@/theme';

jest.mock('@/components/Icon/LocalIcon', () => ({ LocalIcon: () => null }));
jest.mock('@/components/Input/Input', () => ({ Input: () => null }));
jest.mock('@/hooks/useAppSafeArea', () => ({ useAppSafeArea: () => ({ top: 20, bottom: 20 }) }));
jest.mock('@/components/Button/ButtonBack', () => ({ ButtonBack: () => null }));

// Sem JSX nas fábricas: o React Compiler injetaria o cache `_c`, que o jest.mock recusa.
type ChatInputProps = {
    onSendMessage: (content: string, attachments?: unknown[]) => Promise<unknown>;
    onTyping: (isTyping: boolean) => void;
    disabled?: boolean;
    placeholder?: string;
    disableAttachments?: boolean;
};
const mockChatInput: { props: ChatInputProps | null } = { props: null };
jest.mock('@/components/ChatInput', () => ({
    __esModule: true,
    default: (props: ChatInputProps) => {
        mockChatInput.props = props;
        return null;
    },
}));

const mockParams: { current: Record<string, string | undefined> } = { current: { id: 'chat-1' } };
const mockRouter = { back: jest.fn(), navigate: jest.fn(), replace: jest.fn(), setParams: jest.fn() };
jest.mock('expo-router', () => ({
    useLocalSearchParams: () => mockParams.current,
    useRouter: () => mockRouter,
}));

const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));
jest.mock('@/services/network/logDeFalha', () => ({ logDeFalha: jest.fn() }));
jest.mock('@/services', () => ({
    useAuthCredentialsService: () => ({ userAuth: { id: 'kc-user' }, authCredentials: null }),
}));

const mockMessages = jest.fn();
jest.mock('@/domain/agility/chat/useCase/useGetChatMessages', () => ({
    ...jest.requireActual('@/domain/agility/chat/useCase/useGetChatMessages'),
    useGetChatMessages: (...a: unknown[]) => mockMessages(...a),
}));
const mockPostMessage = jest.fn();
jest.mock('@/domain/agility/chat/useCase/usePostMessage', () => ({
    usePostMessage: () => ({ mutateAsync: mockPostMessage, isPending: false }),
}));
const mockUpload = jest.fn();
jest.mock('@/domain/agility/chat/useCase/useChatAttachmentUpload', () => ({
    useChatAttachmentUpload: () => ({ uploadAttachments: mockUpload, isLoading: false }),
}));
type WsOptions = {
    enabled: boolean;
    chatId?: string;
    onHistory: (d: { chatId: string; messages: unknown[] }) => void;
    onMessage: (m: Record<string, unknown>) => void;
    onChatClosed: (chatId: string) => void;
    onMessagesRead: (d: { chatId: string }) => void;
    onMessagesDelivered: (d: { chatId: string; deliveredAt?: string }) => void;
};
const mockWs: { options: WsOptions | null; connected: boolean } = { options: null, connected: true };
const mockMarkAsReadWS = jest.fn();
const mockTypingStart = jest.fn();
const mockTypingStop = jest.fn();
jest.mock('@/domain/agility/chat/useCase/useChatWebSocket', () => ({
    useChatWebSocket: (options: WsOptions) => {
        mockWs.options = options;
        return {
            isConnected: mockWs.connected,
            emitTypingStart: mockTypingStart,
            emitTypingStop: mockTypingStop,
            markAsRead: mockMarkAsReadWS,
        };
    },
}));
const mockGetChat = jest.fn();
const mockMarkRead = jest.fn();
jest.mock('@/domain/agility/chat/chatService', () => ({
    ...jest.requireActual('@/domain/agility/chat/chatService'),
    getChatService: (...a: unknown[]) => mockGetChat(...a),
    markChatReadService: (...a: unknown[]) => mockMarkRead(...a),
}));
const mockFindOrCreate = jest.fn();
jest.mock('@/domain/agility/chat/useCase/openSupportChat', () => ({
    ...jest.requireActual('@/domain/agility/chat/useCase/openSupportChat'),
    findOrCreateSupportChatId: (...a: unknown[]) => mockFindOrCreate(...a),
}));
const mockTicket: { current: Record<string, unknown> | undefined } = { current: undefined };
jest.mock('@/domain/agility/ticket/useCase/useGetTicketByChatId', () => ({
    useGetTicketByChatId: () => ({ ticket: mockTicket.current }),
}));
jest.mock('@/domain/agility/ticket/useCase/useResolveByRequester', () => ({
    useResolveByRequester: () => ({ mutate: jest.fn(), isPending: false }),
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const SuporteChatPage = require('../[id]').default;

const AGORA = new Date();
const minutosAtras = (n: number) => new Date(AGORA.getTime() - n * 60_000).toISOString();

const doSuporte = {
    id: 'm1',
    chatId: 'chat-1',
    senderId: 'op-1',
    senderType: 'SUPPORT',
    content: 'Olá, em que posso ajudar?',
    createdAt: minutosAtras(10),
};
const doMotorista = {
    id: 'm2',
    chatId: 'chat-1',
    senderId: 'interno-9',
    senderKeycloakUserId: 'kc-user',
    senderType: 'DRIVER',
    content: 'Minha rota sumiu',
    createdAt: minutosAtras(5),
};

function estadoMensagens(messages: unknown[] | undefined, extra: Record<string, unknown> = {}) {
    return { messages, isLoading: false, isError: false, refetch: jest.fn(), ...extra };
}

let queryClient: QueryClient;
let renderer: TestRenderer.ReactTestRenderer;

function tela() {
    return (
        <QueryClientProvider client={queryClient}>
            <ThemeProvider theme={theme}>
                <ChatProvider>
                    <SuporteChatPage />
                </ChatProvider>
            </ThemeProvider>
        </QueryClientProvider>
    );
}

async function montar() {
    await act(async () => {
        renderer = TestRenderer.create(tela());
    });
}

async function rerender() {
    await act(async () => {
        renderer.update(tela());
    });
}

function textos(): string[] {
    return renderer.root
        .findAll((n) => (n.type as unknown) === RNText)
        .map((t) => [t.props.children].flat(Infinity).filter((c) => typeof c === 'string' || typeof c === 'number').join(''))
        .filter(Boolean);
}

function textoComCor(texto: string): string | undefined {
    const node = renderer.root.findAll((n) => (n.type as unknown) === RNText).find((t) => [t.props.children].flat().join('') === texto);
    const style = [node?.props.style].flat(Infinity).filter(Boolean) as { color?: string }[];
    return style.reverse().find((s) => s.color)?.color;
}

beforeEach(() => {
    jest.clearAllMocks();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockParams.current = { id: 'chat-1' };
    mockWs.connected = true;
    mockWs.options = null;
    mockChatInput.props = null;
    mockTicket.current = { id: 't-1', ticketNumber: 'P-0042', status: 'OPEN' };
    mockMessages.mockReturnValue(estadoMensagens([doSuporte, doMotorista]));
    mockGetChat.mockResolvedValue({ success: true, result: { id: 'chat-1', status: 'ACTIVE', subject: 'Rota' } });
    mockMarkRead.mockResolvedValue({ success: true });
    mockPostMessage.mockResolvedValue({ success: true });
    useChatStore.setState({ optimisticMessages: {}, typingUsers: {}, isConnected: true });
});

afterEach(() => {
    act(() => renderer?.unmount());
});

describe('lista de mensagens', () => {
    it('mostra o separador de data, o remetente do suporte e as duas mensagens na ordem', async () => {
        await montar();
        const t = textos();
        expect(t).toEqual(expect.arrayContaining(['Hoje', 'Suporte', doSuporte.content, doMotorista.content]));
        expect(t.indexOf(doSuporte.content)).toBeLessThan(t.indexOf(doMotorista.content));
        // Só a mensagem própria tem o tique; ainda não lida.
        expect(t.filter((x) => x === '✓')).toHaveLength(1);
        expect(t).toContain('Protocolo: P-0042');
        expect(t).toContain('Em aberto');
        expect(t).toContain('Conectado');
    });

    it('marca a conversa como lida no REST e no socket', async () => {
        await montar();
        expect(mockMarkRead).toHaveBeenCalledWith('chat-1', 'kc-user');
        expect(mockMarkAsReadWS).toHaveBeenCalledWith('chat-1', 'm2');
        expect(mockGetChat).toHaveBeenCalledWith('chat-1');
    });

    it('vira ✓✓ azul quando o operador lê, e ✓✓ quando a mensagem é entregue', async () => {
        await montar();
        await act(async () => mockWs.options!.onMessagesDelivered({ chatId: 'chat-1', deliveredAt: AGORA.toISOString() }));
        expect(textos()).toContain('✓✓');
        const corEntregue = textoComCor('✓✓');
        await act(async () => mockWs.options!.onMessagesRead({ chatId: 'chat-1' }));
        expect(textoComCor('✓✓')).not.toEqual(corEntregue);
        expect(textoComCor('✓✓')).toEqual(theme.colors.wazeBlue);
    });

    it('estados vazios: carregando, erro com tentar de novo e conversa sem mensagens', async () => {
        const refetch = jest.fn();
        mockMessages.mockReturnValue(estadoMensagens(undefined, { isLoading: true }));
        await montar();
        expect(textos()).toContain('Carregando conversa...');

        mockMessages.mockReturnValue(estadoMensagens(undefined, { isError: true, refetch }));
        await rerender();
        expect(textos()).toContain('Não foi possível carregar a conversa. Verifique sua conexão.');
        const botao = renderer.root.findAll((n) => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function')[0];
        act(() => botao.props.onPress());
        expect(refetch).toHaveBeenCalled();

        mockMessages.mockReturnValue(estadoMensagens([]));
        await rerender();
        expect(textos()).toContain('Nenhuma mensagem ainda. Envie a primeira mensagem!');
    });
});

describe('envio', () => {
    it('texto puro vai direto para o postMessage, com o keycloak como senderId', async () => {
        await montar();
        let outcome: unknown;
        await act(async () => {
            outcome = await mockChatInput.props!.onSendMessage('bom dia');
        });
        expect(mockPostMessage).toHaveBeenCalledWith({ chatId: 'chat-1', content: 'bom dia', senderId: 'kc-user' });
        expect(outcome).toEqual(expect.objectContaining({ unsentText: '', unsentAttachments: [] }));
    });

    it('anexo: a bolha otimista aparece antes do upload terminar e a mensagem leva a chave e o tempId', async () => {
        let terminarUpload: (v: unknown) => void = () => undefined;
        mockUpload.mockReturnValue(new Promise((resolve) => (terminarUpload = resolve)));
        await montar();

        let envio: Promise<unknown> = Promise.resolve();
        await act(async () => {
            envio = mockChatInput.props!.onSendMessage('segue o comprovante', [
                { uri: 'file:///tmp/nota.pdf', name: 'nota.pdf', mimeType: 'application/pdf', type: 'document' },
            ]);
        });
        const otimistas = useChatStore.getState().optimisticMessages['chat-1'];
        expect(otimistas).toHaveLength(1);
        expect(otimistas[0].id).toMatch(/^temp-/);
        expect(textos()).toEqual(expect.arrayContaining(['nota.pdf', 'segue o comprovante']));

        await act(async () => {
            terminarUpload({ result: { urls: ['chats/chat-1/nota.pdf'] } });
            await envio;
        });
        expect(mockUpload).toHaveBeenCalledWith({
            files: [{ uri: 'file:///tmp/nota.pdf', name: 'nota.pdf', mimeType: 'application/pdf' }],
            chatId: 'chat-1',
        });
        expect(mockPostMessage).toHaveBeenCalledWith(
            expect.objectContaining({
                chatId: 'chat-1',
                content: 'segue o comprovante',
                senderId: 'kc-user',
                attachmentUrl: 'chats/chat-1/nota.pdf',
                tempId: otimistas[0].id,
            }),
        );
    });

    it('anexo com upload recusado: a bolha some, o anexo volta como não enviado e sai um aviso', async () => {
        mockUpload.mockRejectedValue(new Error('falhou'));
        await montar();
        const anexo = { uri: 'file:///tmp/a.jpg', name: 'a.jpg', mimeType: 'image/jpeg', type: 'image' };
        let outcome: { unsentAttachments?: unknown[] } = {};
        await act(async () => {
            outcome = (await mockChatInput.props!.onSendMessage('', [anexo])) as typeof outcome;
        });
        expect(useChatStore.getState().optimisticMessages['chat-1'] ?? []).toHaveLength(0);
        expect(outcome.unsentAttachments).toEqual([anexo]);
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Não foi possível enviar a mensagem', type: 'error' });
    });

    it('envio recusado por chat encerrado trava a tela', async () => {
        mockPostMessage.mockRejectedValue({ response: { data: { message: 'Chat encerrado' } } });
        await montar();
        await act(async () => {
            await mockChatInput.props!.onSendMessage('oi');
        });
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Este atendimento já foi encerrado.', type: 'error' });
        expect(textos()).toContain('Finalizado');
        expect(mockChatInput.props!.disabled).toBe(true);
        expect(mockChatInput.props!.placeholder).toBe('Chat finalizado');
    });

    it('mescla: a otimista de texto some quando a mensagem do servidor chega', async () => {
        useChatStore.getState().addOptimisticMessage('chat-1', {
            id: 'temp-1',
            chatId: 'chat-1',
            senderId: 'kc-user',
            senderType: 'DRIVER',
            content: 'chegou?',
            status: 'SENT',
            createdAt: minutosAtras(1),
        } as never);
        await montar();
        expect(textos().filter((x) => x === 'chegou?')).toHaveLength(1);
        expect(textos()).toContain('✓');

        mockMessages.mockReturnValue(
            estadoMensagens([
                doSuporte,
                doMotorista,
                { ...doMotorista, id: 'm3', content: 'chegou?', createdAt: minutosAtras(1) },
            ]),
        );
        await rerender();
        expect(textos().filter((x) => x === 'chegou?')).toHaveLength(1);
    });
});

describe('socket', () => {
    it('mensagem nova de outro remetente entra na lista e marca como lida; a própria e a repetida não', async () => {
        await montar();
        mockMarkRead.mockClear();
        const nova = { id: 'm9', chatId: 'chat-1', senderId: 'op-1', senderType: 'SUPPORT', content: 'Já verifico', createdAt: AGORA.toISOString() };
        await act(async () => mockWs.options!.onMessage(nova));
        await act(async () => mockWs.options!.onMessage(nova));
        await act(async () => mockWs.options!.onMessage({ ...nova, id: 'm10', senderId: 'kc-user', content: 'minha' }));
        await act(async () => mockWs.options!.onMessage({ ...nova, id: 'm11', chatId: 'outro', content: 'de outro chat' }));

        const t = textos();
        expect(t.filter((x) => x === 'Já verifico')).toHaveLength(1);
        expect(t).not.toContain('minha');
        expect(t).not.toContain('de outro chat');
        expect(mockMarkRead).toHaveBeenCalledTimes(2);
    });

    it('anexo próprio de volta pelo socket (senderId interno, como o servidor manda) não duplica a bolha que ainda envia', async () => {
        // O servidor grava `senderId` = id interno do motorista e `senderKeycloakUserId` = keycloak, e faz o
        // broadcast ANTES de responder o POST: a mensagem chega pelo socket com a bolha otimista ainda na tela.
        useChatStore.getState().addOptimisticMessage('chat-1', {
            id: 'temp-9',
            chatId: 'chat-1',
            senderId: 'kc-user',
            senderType: 'DRIVER',
            content: 'foto da carga',
            attachmentUrl: 'file:///foto.jpg',
            attachmentType: 'image',
            status: 'SENT',
            createdAt: minutosAtras(0),
        } as never);
        await montar();
        mockMarkRead.mockClear();
        await act(async () =>
            mockWs.options!.onMessage({
                ...doMotorista,
                id: 'm20',
                content: 'foto da carga',
                attachmentUrl: 'https://s3.exemplo/foto.jpg?assinada',
                attachmentType: 'image',
                createdAt: minutosAtras(0),
            }),
        );
        expect(textos().filter((x) => x === 'foto da carga')).toHaveLength(1);
        expect(mockMarkRead).not.toHaveBeenCalled();

        // A do operador também traz `senderKeycloakUserId` (o dele): entra na lista.
        await act(async () =>
            mockWs.options!.onMessage({ ...doSuporte, id: 'm21', senderKeycloakUserId: 'kc-op', content: 'recebi a foto', createdAt: minutosAtras(0) }),
        );
        expect(textos()).toContain('recebi a foto');
    });

    it('histórico do join vai para o cache das mensagens', async () => {
        await montar();
        await act(async () => mockWs.options!.onHistory({ chatId: 'chat-1', messages: [doSuporte] }));
        const cache = queryClient.getQueryData(chatMessagesKey('chat-1')) as unknown;
        expect(JSON.stringify(cache)).toContain(doSuporte.content);
    });

    it('chat_closed desta conversa trava a tela e oferece novo atendimento', async () => {
        await montar();
        await act(async () => mockWs.options!.onChatClosed('outro'));
        expect(textos()).not.toContain('Finalizado');
        await act(async () => mockWs.options!.onChatClosed('chat-1'));
        expect(textos()).toEqual(expect.arrayContaining(['Finalizado', 'Novo atendimento']));
        expect(mockChatInput.props!.disableAttachments).toBe(true);
    });

    it('digitação: start, stop automático em 3 s e stop explícito', async () => {
        jest.useFakeTimers();
        try {
            await montar();
            act(() => mockChatInput.props!.onTyping(true));
            expect(mockTypingStart).toHaveBeenCalledWith('chat-1');
            act(() => jest.advanceTimersByTime(3000));
            expect(mockTypingStop).toHaveBeenCalledTimes(1);
            act(() => mockChatInput.props!.onTyping(false));
            expect(mockTypingStop).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
        }
    });

    it('digitação: sair da tela digitando cancela o stop de 3 s (o socket já foi descartado)', async () => {
        jest.useFakeTimers();
        try {
            await montar();
            act(() => mockChatInput.props!.onTyping(true));
            act(() => renderer.unmount());
            renderer = undefined as never;
            act(() => jest.advanceTimersByTime(3000));
            expect(mockTypingStop).not.toHaveBeenCalled();
        } finally {
            jest.useRealTimers();
        }
    });
});

describe('rascunho', () => {
    it('1º envio cria o chat, manda para ele e troca a rota para o chat novo', async () => {
        mockParams.current = { id: 'novo', assunto: 'Rota', servico: 'svc-7' };
        mockMessages.mockReturnValue(estadoMensagens(undefined));
        mockFindOrCreate.mockResolvedValue('chat-novo');
        await montar();
        expect(textos()).toEqual(expect.arrayContaining(['Nova conversa', 'Envie a primeira mensagem para abrir o atendimento.']));
        expect(textos()).not.toContain('Em aberto');

        await act(async () => {
            await mockChatInput.props!.onSendMessage('preciso de ajuda');
        });
        expect(mockFindOrCreate).toHaveBeenCalledWith({ driverId: 'kc-user', subject: 'Rota', serviceId: 'svc-7' });
        expect(mockPostMessage).toHaveBeenCalledWith({ chatId: 'chat-novo', content: 'preciso de ajuda', senderId: 'kc-user' });
        expect(mockRouter.setParams).toHaveBeenCalledWith({ id: 'chat-novo', assunto: undefined, servico: undefined });
    });
});
