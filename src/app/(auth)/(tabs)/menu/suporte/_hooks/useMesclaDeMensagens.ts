import { useMemo } from 'react';

import type { ChatMessage, useGetChatMessages } from '@/domain/agility/chat';
import { buildChatFlatItems, type ChatFlatItem } from '@/domain/agility/chat/utils/chatMessageDisplay';
import { toChatMessage } from '@/domain/agility/chat/utils/messageUtils';

interface Params {
  chatId: string | undefined;
  messagesFromAPI: ReturnType<typeof useGetChatMessages>['messages'];
  /** Mensagens que chegaram pelo socket (ver `useSocketDoSuporte`). */
  wsMessages: ChatMessage[];
  getMergedMessages: (chatId: string, serverMessages: ChatMessage[]) => ChatMessage[];
  optimisticMessages: Record<string, ChatMessage[]>;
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
  optimisticMessages,
}: Params) {
  'use no memo';
  const convertedApiMessages = useMemo(
    () => (messagesFromAPI || []).map(msg => toChatMessage(msg, chatId || '')),
    [messagesFromAPI, chatId],
  );

  // ✅ PERFORMANCE: Memoizar mesclagem de mensagens para evitar recomputação
  const optimisticMessagesForChat = optimisticMessages[chatId || ''];
  const messages = useMemo(
    () => getMergedMessages(chatId || '', [...convertedApiMessages, ...wsMessages]),
    [chatId, convertedApiMessages, wsMessages, optimisticMessagesForChat]
  );

  const flatData = useMemo<ChatFlatItem[]>(() => buildChatFlatItems(messages), [messages]);

  return flatData;
}
