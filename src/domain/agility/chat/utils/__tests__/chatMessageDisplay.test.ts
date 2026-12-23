import { MessageStatus, ParticipantType, type ChatMessage } from '../../dto/types';
import {
  apiErrorText,
  buildChatFlatItems,
  chatSenderLabel,
  formatChatDate,
  getReadState,
  isOwnChatMessage,
  typingIndicatorText,
} from '../chatMessageDisplay';

const msg = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: 'm1',
  chatId: 'c1',
  senderId: 'op-1',
  senderType: ParticipantType.DRIVER,
  content: 'oi',
  status: MessageStatus.SENT,
  createdAt: '2026-12-20T12:00:00.000Z',
  ...over,
});

describe('getReadState', () => {
  it('temp- é pendente, mesmo com marca de leitura do outro lado', () => {
    expect(getReadState(msg({ id: 'temp-1' }), '2026-12-21T00:00:00.000Z', null)).toBe('pending');
  });

  it('lida pela própria mensagem ou por marca do operador posterior a ela', () => {
    expect(getReadState(msg({ readAt: '2026-12-20T12:01:00.000Z' }), null, null)).toBe('read');
    expect(getReadState(msg({ status: MessageStatus.READ }), null, null)).toBe('read');
    expect(getReadState(msg(), '2026-12-20T12:00:00.000Z', null)).toBe('read');
    expect(getReadState(msg(), '2026-12-20T11:59:59.000Z', null)).toBe('sent');
  });

  it('entregue pela própria mensagem ou por marca de entrega posterior', () => {
    expect(getReadState(msg({ deliveredAt: 'x' }), null, null)).toBe('delivered');
    expect(getReadState(msg({ status: MessageStatus.DELIVERED }), null, null)).toBe('delivered');
    expect(getReadState(msg(), null, '2026-12-20T12:00:01.000Z')).toBe('delivered');
  });
});

describe('buildChatFlatItems', () => {
  it('um separador por dia e isLast na última mensagem de cada dia', () => {
    const a = msg({ id: 'a', createdAt: '2026-12-18T13:00:00.000Z' });
    const b = msg({ id: 'b', createdAt: '2026-12-18T14:00:00.000Z' });
    const c = msg({ id: 'c', createdAt: '2026-12-19T13:00:00.000Z' });
    const items = buildChatFlatItems([a, b, c]);
    expect(items.map((i) => (i.type === 'date' ? `D:${i.date}` : `${i.msg.id}:${i.isLast}`))).toEqual([
      `D:${formatChatDate(a.createdAt)}`,
      'a:false',
      'b:true',
      `D:${formatChatDate(c.createdAt)}`,
      'c:true',
    ]);
  });

  it('lista vazia não gera separador', () => {
    expect(buildChatFlatItems([])).toEqual([]);
  });
});

describe('formatChatDate', () => {
  it('hoje e ontem por extenso', () => {
    const ontem = new Date();
    ontem.setDate(ontem.getDate() - 1);
    expect(formatChatDate(new Date())).toBe('Hoje');
    expect(formatChatDate(ontem.toISOString())).toBe('Ontem');
  });
});

describe('isOwnChatMessage', () => {
  it('casa pelo keycloak do servidor, pelo senderId da otimista ou cai no tipo DRIVER', () => {
    const suporte = { senderType: ParticipantType.SUPPORT };
    expect(isOwnChatMessage(msg({ ...suporte, senderKeycloakUserId: 'kc' }), 'kc', null)).toBe(true);
    expect(isOwnChatMessage(msg({ ...suporte, senderId: 'kc' }), undefined, 'kc')).toBe(true);
    expect(isOwnChatMessage(msg(suporte), 'kc', 'kc')).toBe(false);
    expect(isOwnChatMessage(msg(), 'kc', 'kc')).toBe(true);
  });
});

describe('rótulos', () => {
  it('suporte e colaborador viram "Suporte"; o resto, "Voce"', () => {
    expect(chatSenderLabel('SUPPORT')).toBe('Suporte');
    expect(chatSenderLabel('collaborator')).toBe('Suporte');
    expect(chatSenderLabel('DRIVER')).toBe('Voce');
  });

  it('indicador de digitação', () => {
    expect(typingIndicatorText(0)).toBeNull();
    expect(typingIndicatorText(1)).toBe('Digitando...');
    expect(typingIndicatorText(3)).toBe('3 pessoas digitando...');
  });
});

describe('apiErrorText', () => {
  it('prefere response.data.message, junta array e cai em message', () => {
    expect(apiErrorText({ response: { data: { message: ['a', 'b'] } }, message: 'x' })).toBe('a b');
    expect(apiErrorText({ response: { data: { message: 'Chat encerrado' } } })).toBe('Chat encerrado');
    expect(apiErrorText(new Error('falhou'))).toBe('falhou');
    expect(apiErrorText(undefined)).toBe('');
  });
});
