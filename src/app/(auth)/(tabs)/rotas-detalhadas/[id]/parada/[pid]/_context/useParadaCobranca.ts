import { useCallback, useEffect, useState } from 'react';

import type { PaymentMethodType } from '@/domain/agility/service/dto/types';

/**
 * Cobrança na entrega e os códigos de confirmação de entrega (T3) e de retirada (T4). `'use no memo'`: ver
 * `useParadaServico`.
 */
export function useParadaCobranca() {
  'use no memo';
  // Estado de pagamento (cobrança na entrega)
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType | null>(null);

  // Estado do código de confirmação de entrega (short-lived — não persistido no draft).
  const [deliveryCode, setDeliveryCode] = useState('');
  const [bypassReasonCode, setBypassReasonCode] = useState<string | null>(null);
  const [bypassReasonText, setBypassReasonText] = useState('');

  // Estado do código de confirmação de retirada (short-lived — não persistido no draft).
  const [pickupCode, setPickupCode] = useState('');
  const [pickupBypassReasonCode, setPickupBypassReasonCode] = useState<string | null>(null);
  const [pickupBypassReasonText, setPickupBypassReasonText] = useState('');

  /** Volta cobrança e códigos ao início: usado pelo `resetState` e pela troca de parada. */
  const zerarCobrancaECodigos = useCallback(() => {
    setShowPaymentModal(false);
    setPaymentAmount('');
    setPaymentMethod(null);
    setDeliveryCode('');
    setBypassReasonCode(null);
    setBypassReasonText('');
    setPickupCode('');
    setPickupBypassReasonCode(null);
    setPickupBypassReasonText('');
  }, []);

  return {
    showPaymentModal,
    setShowPaymentModal,
    paymentAmount,
    setPaymentAmount,
    paymentMethod,
    setPaymentMethod,
    deliveryCode,
    setDeliveryCode,
    bypassReasonCode,
    setBypassReasonCode,
    bypassReasonText,
    setBypassReasonText,
    pickupCode,
    setPickupCode,
    pickupBypassReasonCode,
    setPickupBypassReasonCode,
    pickupBypassReasonText,
    setPickupBypassReasonText,
    zerarCobrancaECodigos,
  };
}

/**
 * Reset da cobrança e dos códigos quando o serviceId muda — evita carregar valores da parada anterior.
 *
 * Fica separado de `useParadaCobranca` de propósito: o estado precisa existir cedo (a hidratação do rascunho o
 * escreve), mas este efeito era o ÚLTIMO do provider e o provider o chama por último, para a ordem dos efeitos não
 * mudar com a quebra em hooks. `zerar` é estável (`useCallback` sem dependências).
 */
export function useZerarCobrancaAoTrocarDeParada(serviceId: string, zerar: () => void) {
  'use no memo';
  useEffect(() => {
    zerar();
  }, [serviceId, zerar]);
}
