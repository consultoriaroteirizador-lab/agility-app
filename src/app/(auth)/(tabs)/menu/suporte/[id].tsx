import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { FlatList, Linking } from 'react-native';

import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';


import {
  ActivityIndicator,
  Box,
  Button,
  Text,
  TextButton,
  TouchableOpacityBox,
  ChatInput,
  ScreenBase
} from '@/components';
import { ButtonBack } from '@/components/Button/ButtonBack';
import {
  ChatMessage,
  ChatWithParticipants,
  ChatStatus,
  ParticipantType,
  MessageStatus,
  useGetChatMessages,
  usePostMessage,
  useChatWebSocket,
  useChatAttachmentUpload,
  useChatContext,
  useTypingUsers,
  useChatStore,
} from '@/domain/agility/chat';
import { getChatService, markChatReadService } from '@/domain/agility/chat/chatService';
import type { AttachmentType, ChatSendOutcome, OutgoingAttachment } from '@/domain/agility/chat/dto/types';
import { upsertMessagesInCache } from '@/domain/agility/chat/useCase/messagesCache';
import {
  findOrCreateSupportChatId,
  isRascunhoDeSuporte,
  supportDraftHref,
} from '@/domain/agility/chat/useCase/openSupportChat';
import {
  attachmentMessageFields,
  normalizeAttachmentName,
  runChatSends,
  type ChatSendStep,
} from '@/domain/agility/chat/useCase/sendChatBatch';
import { useDisconnectedNotice } from '@/domain/agility/chat/useCase/useDisconnectedNotice';
import { CHAT_OFFLINE_POLL_MS } from '@/domain/agility/chat/useCase/useGetChatMessages';
import { supportUnreadKey } from '@/domain/agility/chat/useCase/useSupportUnreadCount';
import { chatUploadErrorMessage } from '@/domain/agility/chat/utils/chatAttachmentMime';
import {
  apiErrorText,
  buildChatFlatItems,
  isOwnChatMessage,
  typingIndicatorText as textoDeDigitacao,
  type ChatFlatItem,
} from '@/domain/agility/chat/utils/chatMessageDisplay';
import { tituloDaConversa } from '@/domain/agility/chat/utils/chatSubject';
import { generateTempId, isRemoteUrl, toChatMessage } from '@/domain/agility/chat/utils/messageUtils';
import { useGetTicketByChatId, useResolveByRequester } from '@/domain/agility/ticket/useCase';
import { podeEncerrarComoSolicitante } from '@/domain/agility/ticket/utils/requesterResolve';
import { KEY_CHATS, KEY_TICKETS } from '@/domain/queryKeys';
import { useAuthCredentialsService } from '@/services';
import { logDeFalha } from '@/services/network/logDeFalha';
import { useToastService } from '@/services/Toast/useToast';
import { measure } from '@/theme';

import { EncerrarAtendimentoPrompt } from './_components/EncerrarAtendimentoPrompt';
import { MessageItem } from './_components/MessageItem';
import { textoAtendimentoEncerrado } from './_utils/atendimentoEncerrado';
import { resolveChatBodyState } from './_utils/chatBodyState';
import { chatParaEnviar } from './_utils/chatParaEnviar';

export default function SuporteChatPage() {
  const { id, returnTo, assunto, servico } = useLocalSearchParams<{
    id?: string;
    returnTo?: string;
    assunto?: string;
    servico?: string;
  }>();
  // Rascunho ("Nova conversa"): ainda não existe chat nem protocolo; os dois nascem no 1º envio.
  const rascunho = isRascunhoDeSuporte(id);
  const chatId = id && !rascunho ? String(id) : undefined;
  const router = useRouter();

  const { userAuth } = useAuthCredentialsService();
  const { showToast } = useToastService();
  const queryClient = useQueryClient();
  const handleOpenAttachment = useCallback(
    (url: string) => {
      // Defesa extra: só abre URL remota (http/https). Hoje o card já desabilita o toque
      // quando não é, mas o Linking não deve depender só disso.
      if (!isRemoteUrl(url)) return;
      Linking.openURL(url).catch(() => {
        showToast({ message: 'Não foi possível abrir o anexo', type: 'error' });
      });
    },
    [showToast],
  );
  const [currentUserSenderId, setCurrentUserSenderId] = useState<string | null>(null);
  const [chatInfo, setChatInfo] = useState<ChatWithParticipants | null>(null);
  const [chatStatus, setChatStatus] = useState<ChatStatus>(ChatStatus.ACTIVE);
  const isChatClosed = chatStatus === ChatStatus.CLOSED || chatInfo?.status === ChatStatus.CLOSED;
  const messagesEndRef = useRef<FlatList>(null);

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

  const { ticket } = useGetTicketByChatId(chatId);

  const [wsMessages, setWsMessages] = useState<ChatMessage[]>([]);

  // Estilo WhatsApp: marca de leitura/entrega do outro participante (operador).
  // Guardamos o timestamp do evento; toda mensagem própria anterior a ele é tratada como lida/entregue.
  const [peerReadAt, setPeerReadAt] = useState<string | null>(null);
  const [peerDeliveredAt, setPeerDeliveredAt] = useState<string | null>(null);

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

  const { mutateAsync: postMessage, isPending: isSending } = usePostMessage();
  // Sem onError aqui: o aviso de falha sai uma vez só, pelo resultado da fila.
  const { uploadAttachments, isLoading: uploadingAttachment } = useChatAttachmentUpload();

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

  // userAuth.id = keycloakUserId (JWT sub). O backend converte para ID interno automaticamente.
  useEffect(() => {
    if (!userAuth?.id) return;
    setCurrentUserSenderId(userAuth.id);
    loadChatInfo();
  }, [userAuth?.id, loadChatInfo]);

  // Marcar como lida quando carregar mensagens
  useEffect(() => {
    if (messagesFromAPI && messagesFromAPI.length > 0 && chatId && userAuth?.id) {
      markChatReadService(chatId, userAuth.id)
        .then(() => queryClient.invalidateQueries({ queryKey: supportUnreadKey(chatId, userAuth.id) }))
        .catch(console.error);
      clearUnread(chatId);
    }
  }, [messagesFromAPI, chatId, userAuth?.id, clearUnread, queryClient]);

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

      // Não adicionar mensagens enviadas pelo próprio usuário (já estão como otimistas)
      if (currentUserSenderId && String(wsMessage.senderId) === String(currentUserSenderId)) {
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

      if (userAuth?.id && chatId) {
        markChatReadService(chatId, userAuth.id)
          .then(() => queryClient.invalidateQueries({ queryKey: supportUnreadKey(chatId, userAuth.id) }))
          .catch(console.error);
        clearUnread(chatId);
      }

      setTimeout(() => {
        messagesEndRef.current?.scrollToEnd({ animated: true });
      }, 100);
    },
    [chatId, userAuth?.id, clearUnread, currentUserSenderId, queryClient],
  );

  // Encerramento (evento do operador ou envio recusado): além de travar a tela,
  // invalida a lista/chat ativo e os protocolos. Sem isso, "Continuar chamado"
  // levava de volta a esta conversa fechada (F4). Invalidar KEY_CHATS também
  // refaz as mensagens desta conversa (a chave delas começa com KEY_CHATS).
  const markClosedLocally = useCallback(() => {
    setChatStatus(ChatStatus.CLOSED);
    queryClient.invalidateQueries({ queryKey: [KEY_CHATS] });
    queryClient.invalidateQueries({ queryKey: [KEY_TICKETS] });
  }, [queryClient]);

  const handleChatClosed = useCallback(
    (closedChatId: string) => {
      if (closedChatId === chatId) markClosedLocally();
    },
    [chatId, markClosedLocally],
  );

  // Encerrar o próprio atendimento: o backend resolve o protocolo e fecha o chat.
  const [isEncerrarVisible, setIsEncerrarVisible] = useState(false);
  const [motivoEncerrar, setMotivoEncerrar] = useState('');
  const [erroEncerrar, setErroEncerrar] = useState<string | undefined>(undefined);
  const resolveByRequester = useResolveByRequester();
  const podeEncerrar = podeEncerrarComoSolicitante(ticket?.status, isChatClosed);
  // Quem encerrou: a motorista nesta tela, ou o que o protocolo diz (ver textoAtendimentoEncerrado).
  const [encerradoNestaTela, setEncerradoNestaTela] = useState(false);
  const avisoEncerrado = textoAtendimentoEncerrado({ encerradoNestaTela, ticket });

  const handleConfirmarEncerrar = useCallback(() => {
    if (!ticket?.id) return;
    setErroEncerrar(undefined);
    resolveByRequester.mutate(
      { id: ticket.id, resolution: motivoEncerrar.trim() || undefined },
      {
        onSuccess: () => {
          setIsEncerrarVisible(false);
          setMotivoEncerrar('');
          setEncerradoNestaTela(true);
          // markClosedLocally já invalida chats e protocolos; o `chat_closed` do
          // socket chega em seguida e cai no mesmo estado.
          markClosedLocally();
          showToast({ message: 'Atendimento encerrado.', type: 'success' });
        },
        onError: (error) => {
          // Mesmo caminho de `handleSendFailure`: a mensagem do backend vem em
          // `response.data.message` e pode ser array (ValidationPipe).
          const texto = apiErrorText(error);
          setErroEncerrar(texto.trim() || 'Não foi possível encerrar agora. Tente de novo.');
        },
      },
    );
  }, [ticket?.id, motivoEncerrar, resolveByRequester, markClosedLocally, showToast]);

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

  // ✅ OTIMIZAÇÃO: Removido useEffect de scroll duplicado
  // O scroll já é feito no onContentSizeChange da FlatList (mais eficiente)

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

  const handleBack = useCallback(() => {
    if (returnTo) {
      // Mesma regra de suporte/index.tsx: volta para a tela de origem em outra aba.
      router.navigate(returnTo as never);
      return;
    }
    router.back();
  }, [returnTo, router]);

  // "Novo atendimento" depois de encerrado: abre o rascunho, e o protocolo só nasce na primeira
  // mensagem (decisão de 09/10/2026). replace: a conversa encerrada não fica na pilha.
  const handleNovoAtendimento = useCallback(() => {
    router.replace(supportDraftHref({ returnTo }));
  }, [router, returnTo]);

  // Guard síncrono do 1º envio do rascunho: dois toques em enviar não abrem dois protocolos
  // (o find-or-create do backend roda sob trava no Redis e a chamada concorrente recebe 400).
  const isCreatingDraftRef = useRef(false);

  // Um passo da fila: texto puro, ou um anexo (bolha local -> upload -> mensagem com a chave).
  // O chat vem por parâmetro: no 1º envio do rascunho ele acabou de nascer e ainda não está na rota.
  const sendStep = useCallback(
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

  const handleSendMessage = useCallback(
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
            if (!userAuth?.id) throw new Error('USER_NOT_IDENTIFIED');
            return findOrCreateSupportChatId({ driverId: userAuth.id, subject: assunto, serviceId: servico });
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
    [chatId, rascunho, isChatClosed, userAuth?.id, assunto, servico, sendStep, handleSendFailure, queryClient, router, showToast],
  );

  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  const isOwnMessage = useCallback(
    (msg: ChatMessage) => isOwnChatMessage(msg, userAuth?.id, currentUserSenderId),
    [currentUserSenderId, userAuth?.id],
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
          onOpenAttachment={handleOpenAttachment}
        />
      );
    },
    [flatData, isOwnMessage, peerReadAt, peerDeliveredAt, handleOpenAttachment],
  );

  const keyExtractor = useCallback(
    (item: ChatFlatItem, index: number) =>
      item.type === 'date'
        ? `date-${item.date}-${index}`
        : `msg-${item.msg.id}-${index}`,
    [],
  );

  const headerTitle = chatInfo?.routeId
    ? `Rota ${chatInfo.routeId}`
    : tituloDaConversa(chatInfo?.subject ?? assunto);

  const headerSubtitle = rascunho
    ? 'Nova conversa'
    : chatInfo?.serviceId
      ? `Servico #${chatInfo.serviceId}`
      : ticket?.ticketNumber
        ? `Protocolo: ${ticket.ticketNumber}`
        : isConnected
          ? 'Online'
          : 'Offline';

  const typingIndicatorText = textoDeDigitacao(typingUsers.length);

  const bodyState = resolveChatBodyState({
    isLoading: isLoadingMessages,
    isError: isMessagesError,
    hasMessages: flatData.length > 0,
  });

  return (
    <ScreenBase
      buttonLeft={<ButtonBack onPress={handleBack} />}
      title={
        <Text preset="text16" fontWeightPreset='bold' color="colorTextPrimary">
          {headerTitle}
        </Text>
      }
    >
      <Box flex={1} backgroundColor="gray50" mt='t10'>
        {/* Header */}

        <Box
          backgroundColor="white"
          px="x16"
          py="y12"
          borderBottomWidth={measure.m1}
          borderBottomColor="gray200"
        >
          <Box flexDirection="row" alignItems="center" gap="x8">
            <Text preset="text12" color="gray500">
              {headerSubtitle}
            </Text>
          </Box>
          <Box flexDirection="row" alignItems="center" gap="x8" mt="y8">

            {/* Rascunho: ainda não há protocolo, então não há status "Em aberto". */}
            {!rascunho && (
            <Box
              backgroundColor={isChatClosed ? 'gray300' : 'gray200'}
              px="x12"
              py="y4"
              borderRadius="s16"
            >
              <Text
                preset="text12"
                color={isChatClosed ? 'gray700' : 'gray600'}
                fontWeightPreset='semibold'
              >
                {isChatClosed ? 'Finalizado' : 'Em aberto'}
              </Text>
            </Box>
            )}

            {isConnected && !isChatClosed && (
              <Box flexDirection="row" alignItems="center" gap="x4">
                <Box
                  width={measure.x8}
                  height={measure.y8}
                  borderRadius="s4"
                  backgroundColor="greenSuccess"
                />
                <Text preset="text10" color="greenSuccess">
                  Conectado
                </Text>
              </Box>
            )}

            {podeEncerrar && (
              <Box flex={1} alignItems="flex-end">
                <TextButton
                  title="Encerrar"
                  preset="textPrimaryUnderline"
                  onPress={() => setIsEncerrarVisible(true)}
                />
              </Box>
            )}
          </Box>
        </Box>

        {/* Messages */}
        <FlatList
          ref={messagesEndRef}
          data={flatData}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          contentContainerStyle={{ padding: measure.y16, flexGrow: 1 }}
          onContentSizeChange={() => {
            messagesEndRef.current?.scrollToEnd({ animated: true });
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

        {/* Typing indicator */}
        {typingIndicatorText && (
          <Box px="x16" py="y8" backgroundColor="gray50">
            <Text preset="text12" color="gray500">
              {typingIndicatorText}
            </Text>
          </Box>
        )}

        {/* Sem tempo real: avisa e segue pelo polling REST */}
        {showOfflineNotice && (
          <Box backgroundColor="gray100" px="x16" py="y8" accessibilityRole="alert">
            <Text preset="text13" color="gray700" textAlign="center">
              {`Sem conexão em tempo real. Atualizando a cada ${CHAT_OFFLINE_POLL_MS / 1000} segundos.`}
            </Text>
          </Box>
        )}

        {/* Chat finalizado */}
        {isChatClosed && (
          <Box backgroundColor="gray100" px="x16" py="y12" alignItems="center" gap="y8">
            <Text preset="text13" color="gray600" textAlign="center">
              {avisoEncerrado}
            </Text>
            <Button
              title="Novo atendimento"
              preset="outline"
              onPress={handleNovoAtendimento}
              width={measure.x300}
            />
          </Box>
        )}

        {/* Input */}
        <ChatInput
          onSendMessage={handleSendMessage}
          onTyping={handleTyping}
          // Só o encerramento trava o campo. Travar durante o envio derrubava o teclado
          // e ele reabria logo depois; o ChatInput já bloqueia o botão enquanto envia.
          disabled={isChatClosed}
          placeholder={isChatClosed ? 'Chat finalizado' : 'Digite uma mensagem...'}
          disableAttachments={isChatClosed || isSending || uploadingAttachment}
        />
      </Box>

      <EncerrarAtendimentoPrompt
        visible={isEncerrarVisible}
        motivo={motivoEncerrar}
        setMotivo={setMotivoEncerrar}
        errorMessage={erroEncerrar}
        isLoading={resolveByRequester.isPending}
        onConfirm={handleConfirmarEncerrar}
        onCancel={() => {
          setIsEncerrarVisible(false);
          setErroEncerrar(undefined);
        }}
      />
    </ScreenBase>
  );
}