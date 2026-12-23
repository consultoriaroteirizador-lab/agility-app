import {
  useChatContext,
  useChatStore,
  useGetChatMessages,
  useTypingUsers,
} from '@/domain/agility/chat';
import { CHAT_OFFLINE_POLL_MS } from '@/domain/agility/chat/useCase/useGetChatMessages';

/**
 * Mensagens da conversa pelo REST (com polling enquanto o socket está fora), o store das bolhas
 * otimistas e quem está digitando. `'use no memo'`: ver `useInfoDaConversa`.
 */
export function useMensagensDoSuporte(chatId: string | undefined) {
  'use no memo';
  const { getMergedMessages, clearUnread } = useChatContext();
  const { optimisticMessages, addOptimisticMessage, removeOptimisticMessage } = useChatStore();
  const typingUsers = useTypingUsers(chatId);

  // O socket da conversa publica o estado no store; enquanto ele está fora, o REST faz polling.
  const socketConnected = useChatStore((s) => s.isConnected);
  const {
    messages: messagesFromAPI,
    isLoading: isLoadingMessages,
    isError: isMessagesError,
    refetch: refetchMessages,
  } = useGetChatMessages(chatId, { refetchIntervalMs: socketConnected ? false : CHAT_OFFLINE_POLL_MS });

  return {
    getMergedMessages,
    clearUnread,
    optimisticMessages,
    addOptimisticMessage,
    removeOptimisticMessage,
    typingUsers,
    messagesFromAPI,
    isLoadingMessages,
    isMessagesError,
    refetchMessages,
  };
}
