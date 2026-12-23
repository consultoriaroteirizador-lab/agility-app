import { useCallback, type RefObject } from 'react';
import { FlatList } from 'react-native';

import { ActivityIndicator, Box, Text, TouchableOpacityBox } from '@/components';
import type { ChatMessage } from '@/domain/agility/chat';
import { isOwnChatMessage, type ChatFlatItem } from '@/domain/agility/chat/utils/chatMessageDisplay';
import { measure } from '@/theme';

import { resolveChatBodyState } from '../_utils/chatBodyState';

import { MessageItem } from './MessageItem';

interface ListaDaConversaProps {
  listRef: RefObject<FlatList | null>;
  flatData: ChatFlatItem[];
  /** keycloak do motorista (`userAuth.id`). */
  userId: string | undefined;
  currentUserSenderId: string | null;
  peerReadAt: string | null;
  peerDeliveredAt: string | null;
  onOpenAttachment: (url: string) => void;
  rascunho: boolean;
  isLoadingMessages: boolean;
  isMessagesError: boolean;
  refetchMessages: () => unknown;
}

/**
 * Lista da conversa (separadores de data e bolhas) com os estados vazios: carregando, erro com
 * "Tentar novamente" e conversa sem mensagens. Rola para o fim quando o conteúdo cresce.
 * `'use no memo'`: saiu da tela, que não é compilada pelo React Compiler (ver suporte/[id].tsx).
 */
export function ListaDaConversa({
  listRef,
  flatData,
  userId,
  currentUserSenderId,
  peerReadAt,
  peerDeliveredAt,
  onOpenAttachment,
  rascunho,
  isLoadingMessages,
  isMessagesError,
  refetchMessages,
}: ListaDaConversaProps) {
  'use no memo';
  const isOwnMessage = useCallback(
    (msg: ChatMessage) => isOwnChatMessage(msg, userId, currentUserSenderId),
    [currentUserSenderId, userId],
  );

  const renderItem = useCallback(
    ({ item, index }: { item: ChatFlatItem; index: number }) => {
      if (item.type === 'date') {
        return (
          <Box alignItems="center" mb="y12" mt="y16">
            <Box backgroundColor="gray200" px="x12" py="y4" borderRadius="s8">
              <Text preset="text12" color="gray600">
                {item.date}
              </Text>
            </Box>
          </Box>
        );
      }

      return (
        <MessageItem
          item={item}
          prevItem={flatData[index - 1]}
          isOwnMessage={isOwnMessage}
          peerReadAt={peerReadAt}
          peerDeliveredAt={peerDeliveredAt}
          onOpenAttachment={onOpenAttachment}
        />
      );
    },
    [flatData, isOwnMessage, peerReadAt, peerDeliveredAt, onOpenAttachment],
  );

  const keyExtractor = useCallback(
    (item: ChatFlatItem, index: number) =>
      item.type === 'date'
        ? `date-${item.date}-${index}`
        : `msg-${item.msg.id}-${index}`,
    [],
  );

  const bodyState = resolveChatBodyState({
    isLoading: isLoadingMessages,
    isError: isMessagesError,
    hasMessages: flatData.length > 0,
  });

  return (
    <FlatList
      ref={listRef}
      data={flatData}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      contentContainerStyle={{ padding: measure.y16, flexGrow: 1 }}
      onContentSizeChange={() => {
        listRef.current?.scrollToEnd({ animated: true });
      }}
      // ✅ REMOVIDO: getItemLayout com altura fixa incorreta causava bugs de scroll
      // Mensagens têm alturas variáveis (texto, imagens, documentos)
      ListEmptyComponent={
        <Box flex={1} py="y32" alignItems="center" justifyContent="center" px="x16">
          {bodyState === 'loading' && (
            <>
              <ActivityIndicator />
              <Text preset="text14" color="gray500" mt="y16">
                Carregando conversa...
              </Text>
            </>
          )}
          {bodyState === 'error' && (
            <>
              <Text preset="text14" color="colorTextError" textAlign="center" mb="y16">
                Não foi possível carregar a conversa. Verifique sua conexão.
              </Text>
              <TouchableOpacityBox
                backgroundColor="primary100"
                px="x24"
                py="y12"
                borderRadius="s8"
                onPress={() => refetchMessages()}
                accessibilityRole="button"
              >
                <Text preset="text14" fontWeightPreset="bold" color="white">
                  Tentar novamente
                </Text>
              </TouchableOpacityBox>
            </>
          )}
          {bodyState === 'ready' && (
            <Text preset="text14" color="gray400" textAlign="center">
              {rascunho
                ? 'Envie a primeira mensagem para abrir o atendimento.'
                : 'Nenhuma mensagem ainda. Envie a primeira mensagem!'}
            </Text>
          )}
        </Box>
      }
    />
  );
}
