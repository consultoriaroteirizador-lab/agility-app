import { useCallback, useEffect, useState } from 'react';

import type { QueryClient } from '@tanstack/react-query';

import { ChatStatus, type ChatWithParticipants, type useGetChatMessages } from '@/domain/agility/chat';
import { getChatService, markChatReadService } from '@/domain/agility/chat/chatService';
import { supportUnreadKey } from '@/domain/agility/chat/useCase/useSupportUnreadCount';
import { KEY_CHATS, KEY_TICKETS } from '@/domain/queryKeys';

interface Params {
  chatId: string | undefined;
  /** keycloak do motorista (`userAuth.id`). */
  userId: string | undefined;
  messagesFromAPI: ReturnType<typeof useGetChatMessages>['messages'];
  clearUnread: (chatId: string) => void;
  queryClient: QueryClient;
}

/**
 * Status e assunto da conversa, o remetente das bolhas otimistas, a leitura pelo REST e o
 * encerramento local. `'use no memo'`: a tela não é compilada pelo React Compiler (ThrowStatement
 * dentro de try/catch) e este código saiu dela; compilado, mudaria a memoização.
 */
export function useInfoDaConversa({ chatId, userId, messagesFromAPI, clearUnread, queryClient }: Params) {
  'use no memo';
  const [currentUserSenderId, setCurrentUserSenderId] = useState<string | null>(null);
  const [chatInfo, setChatInfo] = useState<ChatWithParticipants | null>(null);
  const [chatStatus, setChatStatus] = useState<ChatStatus>(ChatStatus.ACTIVE);
  const isChatClosed = chatStatus === ChatStatus.CLOSED || chatInfo?.status === ChatStatus.CLOSED;

  // Busca info do chat apenas para status e subject (mais leve)
  const loadChatInfo = useCallback(() => {
    if (!chatId) return;
    getChatService(chatId)
      .then((result) => {
        if (result.success && result.result) {
          const chat = result.result as unknown as ChatWithParticipants;
          setChatInfo(chat);
          setChatStatus(chat.status || ChatStatus.ACTIVE);
        }
      })
      .catch((error) => {
        console.error('[SuporteChatPage] Error loading chat info:', error);
      });
  }, [chatId]);

  // userId (userAuth.id) = keycloakUserId (JWT sub). O backend converte para ID interno automaticamente.
  useEffect(() => {
    if (!userId) return;
    setCurrentUserSenderId(userId);
    loadChatInfo();
  }, [userId, loadChatInfo]);

  // Marcar como lida quando carregar mensagens
  useEffect(() => {
    if (messagesFromAPI && messagesFromAPI.length > 0 && chatId && userId) {
      markChatReadService(chatId, userId)
        .then(() => queryClient.invalidateQueries({ queryKey: supportUnreadKey(chatId, userId) }))
        .catch(console.error);
      clearUnread(chatId);
    }
  }, [messagesFromAPI, chatId, userId, clearUnread, queryClient]);

  // Encerramento (evento do operador ou envio recusado): além de travar a tela,
  // invalida a lista/chat ativo e os protocolos. Sem isso, "Continuar chamado"
  // levava de volta a esta conversa fechada (F4). Invalidar KEY_CHATS também
  // refaz as mensagens desta conversa (a chave delas começa com KEY_CHATS).
  const markClosedLocally = useCallback(() => {
    setChatStatus(ChatStatus.CLOSED);
    queryClient.invalidateQueries({ queryKey: [KEY_CHATS] });
    queryClient.invalidateQueries({ queryKey: [KEY_TICKETS] });
  }, [queryClient]);

  return { currentUserSenderId, chatInfo, isChatClosed, markClosedLocally };
}
