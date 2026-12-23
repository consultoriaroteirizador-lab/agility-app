import { useEffect } from 'react';
import { Image } from 'react-native';

import { Box, Text, TouchableOpacityBox } from '@/components';
import type { ChatMessage } from '@/domain/agility/chat';
import {
  chatSenderLabel,
  formatChatTime,
  getReadState,
  IMAGE_EXTENSION_REGEX,
  type ChatFlatItem,
} from '@/domain/agility/chat/utils/chatMessageDisplay';
import { isRemoteUrl } from '@/domain/agility/chat/utils/messageUtils';
import { measure } from '@/theme';

// Bolha de uma mensagem da conversa de suporte. Sem 'use no memo': já era compilada pelo
// React Compiler quando morava em suporte/[id].tsx (a tela em si não é).

interface MessageItemProps {
  item: Extract<ChatFlatItem, { type: 'message' }>;
  prevItem: ChatFlatItem | undefined;
  isOwnMessage: (msg: ChatMessage) => boolean;
  peerReadAt: string | null;
  peerDeliveredAt: string | null;
  onOpenAttachment: (url: string) => void;
}

export function MessageItem({ item, prevItem, isOwnMessage, peerReadAt, peerDeliveredAt, onOpenAttachment }: MessageItemProps) {
  const { msg, isLast } = item;
  const prevMsg = prevItem?.type === 'message' ? prevItem.msg : null;
  const isOwn = isOwnMessage(msg);
  const isSameSender = prevMsg && prevMsg.senderId === msg.senderId;
  const showSenderName = !isOwn && !isSameSender;
  const hasAttachment = msg.attachmentUrl;
  const isImage =
    msg.attachmentType?.toLowerCase() === 'image' ||
    (msg.attachmentUrl && IMAGE_EXTENSION_REGEX.test(msg.attachmentUrl));
  // Só URL http(s) do servidor abre. URI local (bolha ainda enviando) e chave do storage não.
  const canOpenAttachment = isRemoteUrl(msg.attachmentUrl);

  // Debug log para anexos
  useEffect(() => {
    if (hasAttachment) {
      console.log('[MessageItem] Renderizando mensagem com anexo:', {
        messageId: msg.id,
        attachmentUrl: msg.attachmentUrl?.substring(0, 100),
        attachmentType: msg.attachmentType,
        isImage,
        hasExtension: msg.attachmentUrl ? IMAGE_EXTENSION_REGEX.test(msg.attachmentUrl) : false,
      });
    }
  }, [hasAttachment, msg.attachmentUrl, msg.attachmentType, isImage, msg.id]);

  return (
    <Box
      mb={isLast ? 'y0' : 'y8'}
      alignItems={isOwn ? 'flex-end' : 'flex-start'}
    // ✅ UX: Não mostrar diferença visual para mensagens otimísticas
    // O usuário não deve perceber demora - mensagem aparece como já enviada
    >
      {showSenderName && (
        <Text preset="text12" color="gray500" mb="y4" ml="x12">
          {chatSenderLabel(msg.senderType)}
        </Text>
      )}

      <Box
        backgroundColor={isOwn ? 'primary100' : 'white'}
        px="x16"
        py="y12"
        borderRadius="s16"
        maxWidth="80%"
        borderWidth={isOwn ? 0 : measure.m1}
        borderColor="gray200"
        shadowColor={isOwn ? 'primary100' : 'gray300'}
        shadowOffset={{ width: 0, height: 1 }}
        shadowOpacity={isOwn ? 0.3 : 0.1}
        shadowRadius={2}
        elevation={2}
      >
        {/* Anexo - Imagem */}
        {hasAttachment && isImage && (
          <Box mb="y8" borderRadius="s8" overflow="hidden" backgroundColor="gray100">
            <Image
              source={{ uri: msg.attachmentUrl }}
              style={{ width: 200, height: 150, borderRadius: 8 }}
              resizeMode="cover"
              onLoadStart={() => console.log('[MessageItem] Iniciando carregamento da imagem:', msg.attachmentUrl?.substring(0, 100))}
              onLoad={({ nativeEvent }) => console.log('[MessageItem] Imagem carregada:', {
                width: nativeEvent.source.width,
                height: nativeEvent.source.height,
              })}
              onError={(e) => console.error('[MessageItem] Erro ao carregar imagem:', {
                error: e.nativeEvent.error,
                attachmentUrl: msg.attachmentUrl,
              })}
            />
          </Box>
        )}

        {/* Anexo - Documento */}
        {hasAttachment && !isImage && (
          <TouchableOpacityBox
            mb="y8"
            backgroundColor={isOwn ? 'primary80' : 'gray100'}
            borderRadius="s8"
            px="x12"
            py="y8"
            flexDirection="row"
            alignItems="center"
            gap="x8"
            disabled={!canOpenAttachment}
            onPress={() => {
              if (msg.attachmentUrl) onOpenAttachment(msg.attachmentUrl);
            }}
            accessibilityRole="link"
            accessibilityLabel={msg.attachmentName ? `Abrir anexo ${msg.attachmentName}` : 'Abrir anexo'}
            opacity={canOpenAttachment ? 1 : 0.6}
          >
            <Text preset="text20">📄</Text>
            <Text
              preset="text13"
              color={isOwn ? 'white' : 'primary100'}
              fontWeightPreset='semibold'
              numberOfLines={1}
              ellipsizeMode="middle"
              flexShrink={1}
            >
              {msg.attachmentName || 'Ver anexo'}
            </Text>
          </TouchableOpacityBox>
        )}

        {/* Texto da mensagem */}
        {msg.content && (
          <Text preset="text14" color={isOwn ? 'white' : 'colorTextPrimary'}>
            {msg.content}
          </Text>
        )}

        {/* Hora e status */}
        <Box
          flexDirection="row"
          alignItems="center"
          justifyContent="flex-end"
          gap="x4"
          mt="y4"
        >
          {/* ✅ UX: Removido "Enviando..." - mensagem aparece como já enviada */}
          <Text preset="text12" color={isOwn ? 'white' : 'gray500'} textAlign="right">
            {formatChatTime(msg.createdAt)}
          </Text>
          {/* Status de entrega/leitura (apenas nas próprias mensagens) */}
          {isOwn && (() => {
            const readState = getReadState(msg, peerReadAt, peerDeliveredAt);
            // ✓ = enviada/pendente; ✓✓ = entregue/lida; cor wazeBlue (ciano) = lida
            const isDouble = readState === 'delivered' || readState === 'read';
            const tickColor = readState === 'read' ? 'wazeBlue' : 'whiteTransparent';
            return (
              <Text preset="text12" color={tickColor} fontWeightPreset="bold">
                {isDouble ? '✓✓' : '✓'}
              </Text>
            );
          })()}
        </Box>
      </Box>
    </Box>
  );
}
