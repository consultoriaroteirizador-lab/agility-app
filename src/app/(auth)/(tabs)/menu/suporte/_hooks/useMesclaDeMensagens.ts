import { useMemo } from 'react';

import type { ChatMessage, useGetChatMessages } from '@/domain/agility/chat';
import { buildChatFlatItems, type ChatFlatItem } from '@/domain/agility/chat/utils/chatMessageDisplay';
import { toChatMessage } from '@/domain/agility/chat/utils/messageUtils';

interface Params {
  chatId: string | undefined;
  messagesFromAPI: ReturnType<typeof useGetChatMessages>['messages'];
  /** Mensagens que chegaram pelo socket (ver `useSocketDoSuporte`). */
  wsMessages: ChatMessage[];
  /**
   * A mescla do `ChatProvider`. É um `useCallback` sobre o mapa `optimisticMessages` do store: muda de
   * identidade só quando as bolhas otimistas mudam, nunca a cada render.
   */
  getMergedMessages: (chatId: string, serverMessages: ChatMessage[]) => ChatMessage[];
}

/**
 * REST + socket + bolhas otimistas numa lista só, já com os separadores de data. A mescla em si é a
 * do `ChatProvider` (`getMergedMessages`); aqui só se monta a entrada e se memoiza.
 * `'use no memo'`: ver `useInfoDaConversa`.
 */
export function useMesclaDeMensagens({
  chatId,
  messagesFromAPI,
  wsMessages,
  getMergedMessages,
}: Params) {
  'use no memo';
  const convertedApiMessages = useMemo(
    () => (messagesFromAPI || []).map(msg => toChatMessage(msg, chatId || '')),
    [messagesFromAPI, chatId],
  );

  // A bolha otimista entra pelo `getMergedMessages`, recriado quando o mapa de otimistas muda.
  const messages = useMemo(
    () => getMergedMessages(chatId || '', [...convertedApiMessages, ...wsMessages]),
    [chatId, convertedApiMessages, wsMessages, getMergedMessages]
  );

  const flatData = useMemo<ChatFlatItem[]>(() => buildChatFlatItems(messages), [messages]);

  return flatData;
}
