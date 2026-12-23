import { useCallback, useEffect, useRef, useState } from 'react';
import type { FlatList } from 'react-native';

import type { QueryClient } from '@tanstack/react-query';

import { type ChatMessage, useChatWebSocket, type useGetChatMessages } from '@/domain/agility/chat';
import { markChatReadService } from '@/domain/agility/chat/chatService';
import { upsertMessagesInCache } from '@/domain/agility/chat/useCase/messagesCache';
import { useDisconnectedNotice } from '@/domain/agility/chat/useCase/useDisconnectedNotice';
import { supportUnreadKey } from '@/domain/agility/chat/useCase/useSupportUnreadCount';
import { toChatMessage } from '@/domain/agility/chat/utils/messageUtils';
import { logDeFalha } from '@/services/network/logDeFalha';

interface Params {
  chatId: string | undefined;
  rascunho: boolean;
  isChatClosed: boolean;
  /** keycloak do motorista (`userAuth.id`). */
  userId: string | undefined;
  currentUserSenderId: string | null;
  messagesFromAPI: ReturnType<typeof useGetChatMessages>['messages'];
  clearUnread: (chatId: string) => void;
  queryClient: QueryClient;
  markClosedLocally: () => void;
}

/**
 * Tempo real da conversa: mensagens novas (guardadas em `wsMessages`), histórico do join, chat
 * encerrado, leitura/entrega pelo operador, "read" do motorista, digitação e o aviso de sem conexão.
 * `listRef` é a lista da tela, rolada para o fim quando chega mensagem. O socket em si (token,
 * reconexão, join) continua todo no `useChatWebSocket`. `'use no memo'`: ver `useInfoDaConversa`.
 */
export function useSocketDoSuporte({
  chatId,
  rascunho,
  isChatClosed,
  userId,
  currentUserSenderId,
  messagesFromAPI,
  clearUnread,
  queryClient,
  markClosedLocally,
}: Params) {
  'use no memo';
  const messagesEndRef = useRef<FlatList>(null);
  const [wsMessages, setWsMessages] = useState<ChatMessage[]>([]);

  // Estilo WhatsApp: marca de leitura/entrega do outro participante (operador).
  // Guardamos o timestamp do evento; toda mensagem própria anterior a ele é tratada como lida/entregue.
  const [peerReadAt, setPeerReadAt] = useState<string | null>(null);
  const [peerDeliveredAt, setPeerDeliveredAt] = useState<string | null>(null);

  // Handler para mensagens recebidas via WebSocket
  const handleNewMessage = useCallback(
    (wsMessage: ChatMessage) => {
      if (wsMessage.chatId !== chatId) return;

      console.log('[handleNewMessage] Nova mensagem recebida via WebSocket:', {
        id: wsMessage.id,
        senderId: wsMessage.senderId,
        content: wsMessage.content?.substring(0, 30),
        currentUserSenderId,
      });

      // Não adicionar mensagens enviadas pelo próprio usuário (já estão como otimistas; a real entra
      // no cache pelo `onSuccess` do POST). O servidor grava `senderId` = id INTERNO do motorista e
      // `senderKeycloakUserId` = keycloak; só a otimista leva o keycloak em `senderId`.
      const propria = wsMessage.senderKeycloakUserId
        ? !!userId && String(wsMessage.senderKeycloakUserId) === String(userId)
        : !!currentUserSenderId && String(wsMessage.senderId) === String(currentUserSenderId);
      if (propria) {
        console.log('[handleNewMessage] Ignorando mensagem própria - já existe como otimista');
        return;
      }

      setWsMessages(prevMessages => {
        const exists = prevMessages.some(msg => msg.id === wsMessage.id);
        if (exists) {
          console.log('[handleNewMessage] Mensagem já existe em wsMessages');
          return prevMessages;
        }
        console.log('[handleNewMessage] Adicionando nova mensagem');
        return [...prevMessages, wsMessage];
      });

      if (userId && chatId) {
        markChatReadService(chatId, userId)
          .then(() => queryClient.invalidateQueries({ queryKey: supportUnreadKey(chatId, userId) }))
          .catch(console.error);
        clearUnread(chatId);
      }

      setTimeout(() => {
        messagesEndRef.current?.scrollToEnd({ animated: true });
      }, 100);
    },
    [chatId, userId, clearUnread, currentUserSenderId, queryClient],
  );

  const handleChatClosed = useCallback(
    (closedChatId: string) => {
      if (closedChatId === chatId) markClosedLocally();
    },
    [chatId, markClosedLocally],
  );

  // Histórico enviado a cada join (inclusive depois de uma queda): vai para o mesmo cache.
  const handleHistory = useCallback(
    (data: { chatId: string; messages: ChatMessage[] }) => {
      if (!chatId || data.chatId !== chatId) return;
      upsertMessagesInCache(queryClient, chatId, data.messages.map((m) => toChatMessage(m, chatId)));
    },
    [chatId, queryClient],
  );

  const { isConnected, emitTypingStart, emitTypingStop, markAsRead: markAsReadWS } = useChatWebSocket({
    enabled: !!chatId,
    chatId: chatId,
    onHistory: handleHistory,
    onMessage: handleNewMessage,
    onChatClosed: handleChatClosed,
    onError: (error) => {
      logDeFalha('[SuporteChatPage] WebSocket error:', error);
    },
    // O operador leu nossas mensagens → marca como lidas (✓✓ azul)
    onMessagesRead: (data) => {
      if (data.chatId !== chatId) return;
      setPeerReadAt(new Date().toISOString());
    },
    // Mensagens entregues ao outro participante → ✓✓
    onMessagesDelivered: (data) => {
      if (data.chatId !== chatId) return;
      setPeerDeliveredAt(data.deliveredAt || new Date().toISOString());
    },
  });
  // No rascunho não há conversa para conectar: o aviso de "sem conexão" seria falso.
  const showOfflineNotice = useDisconnectedNotice(isConnected) && !isChatClosed && !rascunho;

  // Emite o "read" do motorista via WS quando há mensagens e estamos conectados.
  // O backend repassa 'messages_read' ao operador (em tempo real), além do REST já existente.
  useEffect(() => {
    if (!isConnected || !chatId || !messagesFromAPI?.length) return;
    const last = messagesFromAPI[messagesFromAPI.length - 1];
    if (last?.id) markAsReadWS(chatId, String(last.id));
  }, [isConnected, chatId, messagesFromAPI, markAsReadWS]);

  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Saiu da tela digitando: só cancela o stop agendado, sem emitir. Os efeitos do `useChatWebSocket`
  // vêm antes deste no mesmo componente, então a limpeza deles roda antes e o socket já foi descartado
  // aqui: o `emitTypingStop` não teria por onde sair.
  useEffect(
    () => () => {
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    },
    [],
  );

  const handleTyping = useCallback(
    (isTyping: boolean) => {
      if (!chatId || !isConnected) return;

      if (isTyping) {
        emitTypingStart(chatId);

        if (typingTimeoutRef.current) {
          clearTimeout(typingTimeoutRef.current);
        }

        typingTimeoutRef.current = setTimeout(() => {
          emitTypingStop(chatId);
        }, 3000);
      } else {
        if (typingTimeoutRef.current) {
          clearTimeout(typingTimeoutRef.current);
        }
        emitTypingStop(chatId);
      }
    },
    [chatId, isConnected, emitTypingStart, emitTypingStop],
  );

  return {
    listRef: messagesEndRef,
    wsMessages,
    peerReadAt,
    peerDeliveredAt,
    isConnected,
    showOfflineNotice,
    handleTyping,
  };
}
