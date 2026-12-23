import { useCallback } from 'react';
import { FlatList } from 'react-native';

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
  usePostMessage,
  useChatAttachmentUpload,
} from '@/domain/agility/chat';
import { isRascunhoDeSuporte, supportDraftHref } from '@/domain/agility/chat/useCase/openSupportChat';
import { CHAT_OFFLINE_POLL_MS } from '@/domain/agility/chat/useCase/useGetChatMessages';
import {
  isOwnChatMessage,
  typingIndicatorText as textoDeDigitacao,
  type ChatFlatItem,
} from '@/domain/agility/chat/utils/chatMessageDisplay';
import { tituloDaConversa } from '@/domain/agility/chat/utils/chatSubject';
import { useGetTicketByChatId } from '@/domain/agility/ticket/useCase';
import { useAuthCredentialsService } from '@/services';
import { useToastService } from '@/services/Toast/useToast';
import { measure } from '@/theme';

import { EncerrarAtendimentoPrompt } from './_components/EncerrarAtendimentoPrompt';
import { MessageItem } from './_components/MessageItem';
import { useAbrirAnexo } from './_hooks/useAbrirAnexo';
import { useEncerrarAtendimento } from './_hooks/useEncerrarAtendimento';
import { useEnvioDoSuporte } from './_hooks/useEnvioDoSuporte';
import { useInfoDaConversa } from './_hooks/useInfoDaConversa';
import { useMensagensDoSuporte } from './_hooks/useMensagensDoSuporte';
import { useMesclaDeMensagens } from './_hooks/useMesclaDeMensagens';
import { useSocketDoSuporte } from './_hooks/useSocketDoSuporte';
import { resolveChatBodyState } from './_utils/chatBodyState';

// A tela não era compilada pelo React Compiler (ThrowStatement dentro de try/catch no envio, hoje em
// _hooks/useEnviarPassoDoChat). 'use no memo' aqui, nos hooks de _hooks/ e nos componentes que saíram
// dela mantém tudo fora do compilador, como antes. A ordem das chamadas abaixo é a da tela
// antiga: os efeitos (queries, mutations, carga do chat, leitura, socket) rodam na mesma sequência.
export default function SuporteChatPage() {
  'use no memo';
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
  const handleOpenAttachment = useAbrirAnexo(showToast);

  const {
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
  } = useMensagensDoSuporte(chatId);

  const { ticket } = useGetTicketByChatId(chatId);

  const { mutateAsync: postMessage, isPending: isSending } = usePostMessage();
  // Sem onError aqui: o aviso de falha sai uma vez só, pelo resultado da fila.
  const { uploadAttachments, isLoading: uploadingAttachment } = useChatAttachmentUpload();

  const { currentUserSenderId, chatInfo, isChatClosed, markClosedLocally } = useInfoDaConversa({
    chatId,
    userId: userAuth?.id,
    messagesFromAPI,
    clearUnread,
    queryClient,
  });

  const {
    isEncerrarVisible,
    setIsEncerrarVisible,
    motivoEncerrar,
    setMotivoEncerrar,
    erroEncerrar,
    setErroEncerrar,
    isEncerrando,
    podeEncerrar,
    avisoEncerrado,
    handleConfirmarEncerrar,
  } = useEncerrarAtendimento({ ticket, isChatClosed, markClosedLocally, showToast });

  const { listRef, wsMessages, peerReadAt, peerDeliveredAt, isConnected, showOfflineNotice, handleTyping } =
    useSocketDoSuporte({
      chatId,
      rascunho,
      isChatClosed,
      userId: userAuth?.id,
      currentUserSenderId,
      messagesFromAPI,
      clearUnread,
      queryClient,
      markClosedLocally,
    });

  const flatData = useMesclaDeMensagens({
    chatId,
    messagesFromAPI,
    wsMessages,
    getMergedMessages,
    optimisticMessages,
  });

  const handleSendMessage = useEnvioDoSuporte({
    chatId,
    rascunho,
    assunto,
    servico,
    isChatClosed,
    userId: userAuth?.id,
    currentUserSenderId,
    postMessage,
    uploadAttachments,
    addOptimisticMessage,
    removeOptimisticMessage,
    markClosedLocally,
    showToast,
    queryClient,
    router,
  });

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
        isLoading={isEncerrando}
        onConfirm={handleConfirmarEncerrar}
        onCancel={() => {
          setIsEncerrarVisible(false);
          setErroEncerrar(undefined);
        }}
      />
    </ScreenBase>
  );
}
