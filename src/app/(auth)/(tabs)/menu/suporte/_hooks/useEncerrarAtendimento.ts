import { useCallback, useState } from 'react';

import { apiErrorText } from '@/domain/agility/chat/utils/chatMessageDisplay';
import { useResolveByRequester, type useGetTicketByChatId } from '@/domain/agility/ticket/useCase';
import { podeEncerrarComoSolicitante } from '@/domain/agility/ticket/utils/requesterResolve';
import type { useToastService } from '@/services/Toast/useToast';

import { textoAtendimentoEncerrado } from '../_utils/atendimentoEncerrado';

interface Params {
  ticket: ReturnType<typeof useGetTicketByChatId>['ticket'];
  isChatClosed: boolean;
  markClosedLocally: () => void;
  showToast: ReturnType<typeof useToastService>['showToast'];
}

/** Prompt "Encerrar atendimento" da motorista. `'use no memo'`: ver `useInfoDaConversa`. */
export function useEncerrarAtendimento({ ticket, isChatClosed, markClosedLocally, showToast }: Params) {
  'use no memo';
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

  return {
    isEncerrarVisible,
    setIsEncerrarVisible,
    motivoEncerrar,
    setMotivoEncerrar,
    erroEncerrar,
    setErroEncerrar,
    isEncerrando: resolveByRequester.isPending,
    podeEncerrar,
    avisoEncerrado,
    handleConfirmarEncerrar,
  };
}
