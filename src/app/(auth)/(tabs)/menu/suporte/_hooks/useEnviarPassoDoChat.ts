import { useCallback } from 'react';

import {
  MessageStatus,
  ParticipantType,
  type ChatMessage,
  type useChatAttachmentUpload,
  type usePostMessage,
} from '@/domain/agility/chat';
import type { AttachmentType } from '@/domain/agility/chat/dto/types';
import {
  attachmentMessageFields,
  normalizeAttachmentName,
  type ChatSendStep,
} from '@/domain/agility/chat/useCase/sendChatBatch';
import { generateTempId } from '@/domain/agility/chat/utils/messageUtils';

interface Params {
  currentUserSenderId: string | null;
  postMessage: ReturnType<typeof usePostMessage>['mutateAsync'];
  uploadAttachments: ReturnType<typeof useChatAttachmentUpload>['uploadAttachments'];
  addOptimisticMessage: (chatId: string, message: ChatMessage) => void;
  removeOptimisticMessage: (chatId: string, tempId: string) => void;
}

/**
 * Um passo da fila de envio: texto puro, ou um anexo (bolha otimista com a URI local -> upload ->
 * mensagem com a chave do storage). `'use no memo'`: ver `useInfoDaConversa`.
 */
export function useEnviarPassoDoChat({
  currentUserSenderId,
  postMessage,
  uploadAttachments,
  addOptimisticMessage,
  removeOptimisticMessage,
}: Params) {
  'use no memo';
  // Um passo da fila: texto puro, ou um anexo (bolha local -> upload -> mensagem com a chave).
  // O chat vem por parâmetro: no 1º envio do rascunho ele acabou de nascer e ainda não está na rota.
  return useCallback(
    async (step: ChatSendStep, chatId: string) => {
      const senderId = currentUserSenderId ?? undefined;

      if (!step.attachment) {
        await postMessage({ chatId, content: step.content, senderId });
        return;
      }

      const attachment = step.attachment;
      const tempId = generateTempId();
      addOptimisticMessage(chatId, {
        id: tempId,
        chatId,
        senderId: currentUserSenderId || '',
        senderType: ParticipantType.DRIVER,
        content: step.content,
        attachmentUrl: attachment.uri, // URI local: aparece na hora
        attachmentType: attachment.type as unknown as AttachmentType,
        attachmentName: normalizeAttachmentName(attachment.name),
        status: MessageStatus.SENT,
        createdAt: new Date().toISOString(),
      });

      try {
        const upload = await uploadAttachments({
          files: [{ uri: attachment.uri, name: attachment.name, mimeType: attachment.mimeType }],
          chatId,
        });
        const key = upload.result?.urls?.[0];
        if (!key) throw new Error('UPLOAD_WITHOUT_KEY');
        // Contrato C5: a chave devolvida pelo /chats/upload vai exatamente como veio.
        // attachmentName exige o agility-services #771 (senão 400 por forbidNonWhitelisted).
        await postMessage({
          chatId,
          content: step.content,
          senderId,
          ...attachmentMessageFields(attachment, key),
          tempId,
        });
      } catch (error) {
        removeOptimisticMessage(chatId, tempId);
        throw error;
      }
    },
    [currentUserSenderId, postMessage, uploadAttachments, addOptimisticMessage, removeOptimisticMessage],
  );
}
