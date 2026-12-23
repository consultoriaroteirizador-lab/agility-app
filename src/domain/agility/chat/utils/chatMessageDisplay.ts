import { MessageStatus, type ChatMessage } from '../dto/types';

/** Extensões que a bolha trata como imagem quando o `attachmentType` não diz. */
export const IMAGE_EXTENSION_REGEX = new RegExp('\\.(jpg|jpeg|png|gif|webp)$', 'i');

/** Item da lista da conversa: separador de data ou mensagem (`isLast` = última do dia). */
export type ChatFlatItem =
  | { type: 'date'; date: string }
  | { type: 'message'; msg: ChatMessage; isLast: boolean };

/** Estado de entrega/leitura de uma mensagem própria (estilo WhatsApp). */
export type ReadState = 'pending' | 'sent' | 'delivered' | 'read';

export function formatChatDate(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  const hoje = new Date();
  const ontem = new Date(hoje);
  ontem.setDate(ontem.getDate() - 1);

  if (d.toDateString() === hoje.toDateString()) return 'Hoje';
  if (d.toDateString() === ontem.toDateString()) return 'Ontem';

  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function formatChatTime(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Bolha ainda não confirmada (`temp-`) é pendente. Depois, lida/entregue pela própria mensagem ou
 * pela marca do outro participante: toda mensagem anterior ao evento conta como lida/entregue.
 */
export function getReadState(
  msg: ChatMessage,
  peerReadAt: string | null,
  peerDeliveredAt: string | null,
): ReadState {
  if (msg.id.startsWith('temp-')) return 'pending';

  const createdMs = new Date(msg.createdAt).getTime();
  const isRead =
    !!msg.readAt ||
    msg.status === MessageStatus.READ ||
    (!!peerReadAt && createdMs <= new Date(peerReadAt).getTime());
  if (isRead) return 'read';

  const isDelivered =
    !!msg.deliveredAt ||
    msg.status === MessageStatus.DELIVERED ||
    (!!peerDeliveredAt && createdMs <= new Date(peerDeliveredAt).getTime());
  if (isDelivered) return 'delivered';

  return 'sent';
}

/** Intercala um separador a cada troca de dia e marca a última mensagem de cada dia. */
export function buildChatFlatItems(messages: ChatMessage[]): ChatFlatItem[] {
  const result: ChatFlatItem[] = [];

  messages.forEach((msg, index) => {
    const date = formatChatDate(msg.createdAt);
    const prevMsg = messages[index - 1];
    const prevDate = prevMsg ? formatChatDate(prevMsg.createdAt) : null;

    if (date !== prevDate) {
      result.push({ type: 'date', date });
    }

    const nextMsg = messages[index + 1];
    const isLast = !nextMsg || formatChatDate(nextMsg.createdAt) !== date;

    result.push({ type: 'message', msg, isLast });
  });

  return result;
}

/**
 * A mensagem é do motorista logado? `userId` é o keycloak do usuário; `currentUserSenderId` é o que
 * a bolha otimista grava em `senderId` (hoje o mesmo keycloak).
 */
export function isOwnChatMessage(
  msg: ChatMessage,
  userId: string | undefined,
  currentUserSenderId: string | null,
): boolean {
  // 1) servidor envia senderId interno + senderKeycloakUserId → casa com o keycloak do usuário
  if (msg.senderKeycloakUserId && userId && String(msg.senderKeycloakUserId) === String(userId)) {
    return true;
  }
  // 2) otimística guarda o keycloak em senderId (== currentUserSenderId)
  if (currentUserSenderId && msg.senderId && String(msg.senderId) === String(currentUserSenderId)) {
    return true;
  }
  // 3) fallback: é o app do motorista, então toda msg do tipo DRIVER é própria
  return String(msg.senderType).toUpperCase().includes('DRIVER');
}

/** Rótulo do remetente na bolha alheia. */
export function chatSenderLabel(senderType: unknown): 'Suporte' | 'Voce' {
  return String(senderType).toUpperCase().includes('SUPPORT') ||
    String(senderType).toUpperCase().includes('COLLABORATOR')
    ? 'Suporte'
    : 'Voce';
}

export function typingIndicatorText(typingCount: number): string | null {
  return typingCount > 0
    ? typingCount === 1
      ? 'Digitando...'
      : `${typingCount} pessoas digitando...`
    : null;
}

/**
 * Texto de erro de uma chamada à API: `response.data.message` (pode ser array, do ValidationPipe),
 * senão `message`, senão vazio.
 */
export function apiErrorText(error: unknown): string {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = (error as any)?.response?.data?.message ?? (error as any)?.message ?? '';
  return Array.isArray(raw) ? raw.join(' ') : String(raw);
}
