import { useCallback, useRef } from 'react';

import type { QueryClient } from '@tanstack/react-query';
import type { useRouter } from 'expo-router';

import type { useChatAttachmentUpload, usePostMessage, ChatMessage } from '@/domain/agility/chat';
import type { ChatSendOutcome, OutgoingAttachment } from '@/domain/agility/chat/dto/types';
import { findOrCreateSupportChatId } from '@/domain/agility/chat/useCase/openSupportChat';
import { runChatSends } from '@/domain/agility/chat/useCase/sendChatBatch';
import { chatUploadErrorMessage } from '@/domain/agility/chat/utils/chatAttachmentMime';
import { apiErrorText } from '@/domain/agility/chat/utils/chatMessageDisplay';
import { KEY_CHATS } from '@/domain/queryKeys';
import type { useToastService } from '@/services/Toast/useToast';

import { chatParaEnviar } from '../_utils/chatParaEnviar';

import { useEnviarPassoDoChat } from './useEnviarPassoDoChat';

interface Params {
  chatId: string | undefined;
  rascunho: boolean;
  assunto: string | undefined;
  servico: string | undefined;
  isChatClosed: boolean;
  /** keycloak do motorista (`userAuth.id`). */
  userId: string | undefined;
  currentUserSenderId: string | null;
  postMessage: ReturnType<typeof usePostMessage>['mutateAsync'];
  uploadAttachments: ReturnType<typeof useChatAttachmentUpload>['uploadAttachments'];
  addOptimisticMessage: (chatId: string, message: ChatMessage) => void;
  removeOptimisticMessage: (chatId: string, tempId: string) => void;
  markClosedLocally: () => void;
  showToast: ReturnType<typeof useToastService>['showToast'];
  queryClient: QueryClient;
  router: ReturnType<typeof useRouter>;
}

/**
 * Envio pelo `ChatInput`: cria o chat no 1º envio do rascunho, roda a fila (texto + anexos) e trata
 * a falha (chat encerrado, upload recusado). Devolve o que não foi enviado para o campo.
 * `'use no memo'`: ver `useInfoDaConversa`.
 */
export function useEnvioDoSuporte({
  chatId,
  rascunho,
  assunto,
  servico,
  isChatClosed,
  userId,
  currentUserSenderId,
  postMessage,
  uploadAttachments,
  addOptimisticMessage,
  removeOptimisticMessage,
  markClosedLocally,
  showToast,
  queryClient,
  router,
}: Params) {
  'use no memo';
  // Trata falha de envio: se o backend recusou por chat encerrado, trava a tela
  // (input desabilitado + banner de finalizado) — cobre o caso de o app não ter
  // recebido o chat_closed em tempo real.
  const handleSendFailure = useCallback(
    (error: unknown, fallbackMsg = 'Não foi possível enviar a mensagem') => {
      const text = apiErrorText(error);
      if (/encerrad|fechad|closed/i.test(text)) {
        markClosedLocally();
        // Não diz quem encerrou: o envio recusado não informa, e o banner abaixo já diz.
        showToast({ message: 'Este atendimento já foi encerrado.', type: 'error' });
        return;
      }
      // Recusa do /chats/upload por tipo ou tamanho: dizer o motivo, não "não foi possível".
      const uploadMessage = chatUploadErrorMessage(error);
      if (uploadMessage) {
        showToast({ message: uploadMessage, type: 'error' });
        return;
      }
      showToast({ message: fallbackMsg, type: 'error' });
    },
    [markClosedLocally, showToast],
  );

  // Guard síncrono do 1º envio do rascunho: dois toques em enviar não abrem dois protocolos
  // (o find-or-create do backend roda sob trava no Redis e a chamada concorrente recebe 400).
  const isCreatingDraftRef = useRef(false);

  const sendStep = useEnviarPassoDoChat({
    currentUserSenderId,
    postMessage,
    uploadAttachments,
    addOptimisticMessage,
    removeOptimisticMessage,
  });

  return useCallback(
    async (content: string, attachments?: OutgoingAttachment[]): Promise<ChatSendOutcome> => {
      const pending = attachments ?? [];
      const naoEnviado = { unsentText: content, unsentAttachments: pending };
      if (isChatClosed) return naoEnviado;
      if (!chatId && isCreatingDraftRef.current) return naoEnviado;

      let alvo: { chatId: string; criado: boolean } | null;
      isCreatingDraftRef.current = !chatId;
      try {
        alvo = await chatParaEnviar({
          chatId,
          rascunho,
          criar: () => {
            if (!userId) throw new Error('USER_NOT_IDENTIFIED');
            return findOrCreateSupportChatId({ driverId: userId, subject: assunto, serviceId: servico });
          },
        });
      } catch {
        isCreatingDraftRef.current = false;
        showToast({ message: 'Não foi possível abrir o atendimento. Tente de novo.', type: 'error' });
        return naoEnviado;
      }
      if (!alvo) {
        isCreatingDraftRef.current = false;
        return naoEnviado;
      }
      const destino = alvo.chatId;

      const outcome = await runChatSends(content, pending, (step) => sendStep(step, destino));

      if (alvo.criado) {
        // O protocolo nasceu: a tela vira a conversa de verdade (mensagens, protocolo, socket).
        // Vale também com falha no envio, para o reenvio cair neste chat e não abrir outro.
        void queryClient.invalidateQueries({ queryKey: [KEY_CHATS] });
        router.setParams({ id: destino, assunto: undefined, servico: undefined });
        isCreatingDraftRef.current = false;
      }

      if (outcome.error) {
        const sentCount = pending.length - outcome.unsentAttachments.length;
        handleSendFailure(
          outcome.error,
          sentCount > 0
            ? `${outcome.unsentAttachments.length} de ${pending.length} anexos não foram enviados. Toque em enviar para tentar de novo.`
            : undefined,
        );
      }
      return outcome;
    },
    [chatId, rascunho, isChatClosed, userId, assunto, servico, sendStep, handleSendFailure, queryClient, router, showToast],
  );
}
