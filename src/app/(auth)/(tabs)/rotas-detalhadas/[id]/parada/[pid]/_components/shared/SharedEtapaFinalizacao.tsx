import { useCallback, useState } from 'react';
import { TextInput, Alert } from 'react-native';

import { Box, Button, ScreenBase, Text, TouchableOpacityBox } from '@/components';
import { ButtonBack } from '@/components/Button/ButtonBack';
import Modal from '@/components/Modal/Modal';
import { SignatureCanvas } from '@/components/SignatureCanvas';
import { requirementsForServiceType } from '@/domain/agility/company/completionRequirements';
import { CODE_INVALID_OFFLINE, codeLooksValid, resolveCodeRequirement } from '@/domain/agility/service/codeGate';
import { resolvePreviousStep } from '@/domain/agility/service/completionStep';
import { PaymentMethodType } from '@/domain/agility/service/dto/types';
import { useCashReturnDueDays } from '@/domain/agility/wallet/useCase/useWithdrawalAllowance';
import { useIsOnline } from '@/services/network/useIsOnline';
import { measure } from '@/theme';
import { formatCurrency } from '@/utils/formatCurrency';
import { parseBRLToCents } from '@/utils/parseCurrency';

import { useParada } from '../../_context/ParadaContext';
import { useServiceCompletion } from '../../_hooks/useServiceCompletion';
import { cashDebtWarningText, showsCashDebtWarning } from '../../_utils/cashDebtWarning';

interface SharedEtapaFinalizacaoProps {
  serviceType: 'entrega' | 'coleta' | 'servico';
}

const SERVICE_TYPE_LABELS = {
  entrega: { artigo: 'esta', substantivo: 'entrega' },
  coleta: { artigo: 'esta', substantivo: 'coleta' },
  servico: { artigo: 'este', substantivo: 'serviço' },
};

const PAYMENT_METHODS = [
  { type: PaymentMethodType.CASH, label: 'Dinheiro' },
  { type: PaymentMethodType.PIX, label: 'PIX' },
  { type: PaymentMethodType.CARD_DEBIT, label: 'Débito' },
  { type: PaymentMethodType.CARD_CREDIT, label: 'Crédito' },
] as const;

const BYPASS_REASONS = [
  { value: 'CLIENTE_SEM_CODIGO', label: 'Cliente não tem o código' },
  { value: 'CLIENTE_AUSENTE', label: 'Cliente ausente' },
  { value: 'OUTRO', label: 'Outro motivo' },
] as const;

/**
 * Formats a numeric string as Brazilian currency while typing
 * @param text - Raw input text
 * @returns Formatted string in "R$ X,XX" format
 */
function formatCurrencyInput(text: string): string {
  // Remove tudo que não é dígito
  const digits = text.replace(/\D/g, '');

  if (digits.length === 0) {
    return '';
  }

  // Converte para centavos
  const cents = parseInt(digits, 10);

  // Formata como reais
  const reais = cents / 100;

  return `R$ ${reais.toLocaleString('pt-BR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function SharedEtapaFinalizacao({ serviceType }: SharedEtapaFinalizacaoProps) {
  console.log('[SharedEtapaFinalizacao] Renderizando...', { serviceType });

  const labels = SERVICE_TYPE_LABELS[serviceType];

  const {
    checklist,
    updateChecklist,
    showSignature,
    setShowSignature,
    setSignature,
    setPhotos,
    setEtapa,
    setDelivered,
    updateRecipient,
    service,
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
    completionRequirements,
  } = useParada();

  const requirements = requirementsForServiceType(completionRequirements, serviceType);

  console.log('[SharedEtapaFinalizacao] useParada()', {
    checklist,
    showSignature,
    requiresPayment: service?.requiresPayment,
  });

  // Safe access to checklist with defaults
  const safeChecklist = {
    documento: checklist?.documento ?? false,
    foto: checklist?.foto ?? false,
    signature: checklist?.signature ?? false,
  };

  console.log('[SharedEtapaFinalizacao] safeChecklist', safeChecklist);

  const { handleFinalizar, isCompleting, canFinalize, missing, blockMessage } = useServiceCompletion(serviceType);

  console.log('[SharedEtapaFinalizacao] useServiceCompletion()', {
    isCompleting,
    canFinalize,
  });

  // A volta e config-aware, espelhando a ida: se a tela de dados (ou a de
  // recebedor) estiver oculta, "voltar" pula direto para o que ainda existe —
  // no limite, para o ponto de decisao (etapa 2), reabrindo a pergunta.
  const handleBack = useCallback(() => {
    const { etapa, resetDelivered } = resolvePreviousStep({ from: 'final', requirements });
    setEtapa(etapa);
    if (resetDelivered) setDelivered(false);
  }, [setEtapa, setDelivered, requirements]);

  const handleFinalizarWrapper = useCallback(() => {
    console.log(`[SharedEtapaFinalizacao] Finalizando ${serviceType}...`);

    // Se o serviço requer pagamento e ainda não foi preenchido, mostrar modal
    if (service?.requiresPayment && !paymentAmount) {
      setShowPaymentModal(true);
      return;
    }

    // Importante: handleFinalizar é async, então capturamos erros aqui
    handleFinalizar().catch((error) => {
      console.error('[SharedEtapaFinalizacao] Erro não tratado:', error);
    });
  }, [handleFinalizar, serviceType, service?.requiresPayment, paymentAmount, setShowPaymentModal]);

  const handleConfirmPayment = useCallback(() => {
    const cents = parseBRLToCents(paymentAmount);

    if (cents === null || cents <= 0) {
      Alert.alert('Valor inválido', 'Digite um valor válido maior que zero.');
      return;
    }

    if (!paymentMethod) {
      Alert.alert('Método de pagamento', 'Selecione o método de pagamento.');
      return;
    }

    // Apenas registra o pagamento e fecha o modal. A finalização real
    // acontece quando o usuário toca explicitamente no botão "Finalizar"
    // — antes essa função chamava handleFinalizar() em sequência, e o
    // botão da tela já aparecia em estado "Finalizando..." sem ação do
    // usuário, parecendo bug.
    setShowPaymentModal(false);
  }, [paymentAmount, paymentMethod, setShowPaymentModal]);

  // Pagamento pendente quando o serviço exige cobrança e ainda não foi preenchido.
  const paymentPending = !!service?.requiresPayment && (!paymentAmount || !paymentMethod);

  // Código de confirmação de entrega (T3) — exigido/bypass conforme configuração da empresa.
  const {
    required: deliveryCodeRequired,
    allowBypass: deliveryCodeAllowBypass,
    allowOfflineCheck: deliveryCodeAllowOfflineCheck,
  } = resolveCodeRequirement(
    service,
    'DELIVERY'
  );
  const [showBypassReasons, setShowBypassReasons] = useState(false);

  const deliveryCodeFilled = codeLooksValid(deliveryCode.trim());
  const bypassReasonValid =
    !!bypassReasonCode && (bypassReasonCode !== 'OUTRO' || bypassReasonText.trim().length > 0);
  // Pendente quando o código é obrigatório e nem o código nem um bypass válido foram informados.
  const deliveryCodePending =
    deliveryCodeRequired && !deliveryCodeFilled && !(deliveryCodeAllowBypass && bypassReasonValid);
  // Sem internet o aparelho só confere a forma do código: com 5 dígitos que não fecham, diz que o código está errado
  // em vez de pedir para informar. Online segue a frase de sempre (quem confere é o servidor).
  const isOnline = useIsOnline();
  const deliveryCodeInvalidOffline =
    !isOnline && deliveryCodeAllowOfflineCheck && /^\d{5}$/.test(deliveryCode.trim()) && !deliveryCodeFilled;

  // Spec 4.3: dinheiro em mão vira dívida para todo motorista, não só o funcionário.
  const showCashDebtWarning = showsCashDebtWarning(paymentMethod);
  // Só busca o resumo quando o aviso aparece (pagamento em dinheiro). Offline = texto sem número.
  const cashReturnDueDays = useCashReturnDueDays({ enabled: showCashDebtWarning });

  return (
    <ScreenBase
      buttonLeft={<ButtonBack onPress={handleBack} />}
      title={
        <Text preset="textTitleScreen" fontWeightPreset="bold" color="colorTextPrimary">
          Verificação final
        </Text>
      }
    >
      <Box flex={1} backgroundColor="white">
        <Box scrollable style={{ paddingBottom: 32 }}>
          <Box paddingTop="y24" paddingBottom="y4">

            <Text preset="text14" color="gray600" marginBottom="y12">
              Verifique se coletou todos os dados necessários para finalizar {labels.artigo} {labels.substantivo}:
            </Text>

            {service?.requiresPayment && (
              <Box
                marginBottom="y12"
                padding="y12"
                borderRadius="s12"
                borderWidth={measure.m1}
                borderColor="primary100"
                backgroundColor="primary10"
              >
                <Text preset="text14" fontWeightPreset="bold" color="primary100">
                  Cobrança obrigatória na entrega
                </Text>
                <Text preset="text12" color="colorTextPrimary" marginTop="t4">
                  {paymentAmount && paymentMethod
                    ? `Pagamento informado: ${paymentAmount} · ${PAYMENT_METHODS.find((m) => m.type === paymentMethod)?.label ?? ''}`
                    : 'Você precisa registrar valor e método de pagamento antes de finalizar.'}
                </Text>
                <TouchableOpacityBox
                  marginTop="t8"
                  onPress={() => setShowPaymentModal(true)}
                >
                  <Text preset="text12" color="primary100" fontWeightPreset="bold">
                    {paymentAmount && paymentMethod ? 'Editar pagamento' : 'Registrar pagamento'}
                  </Text>
                </TouchableOpacityBox>
              </Box>
            )}

            {deliveryCodeRequired && (
              <Box
                marginBottom="y12"
                padding="y12"
                borderRadius="s12"
                borderWidth={measure.m1}
                borderColor="primary100"
                backgroundColor="primary10"
              >
                <Text preset="text14" fontWeightPreset="bold" color="primary100">
                  Código de confirmação de entrega
                </Text>
                <Text preset="text12" color="colorTextPrimary" marginTop="t4" marginBottom="b8">
                  Peça ao cliente o código de confirmação para finalizar esta entrega.
                </Text>

                <Box
                  borderWidth={measure.m1}
                  borderColor="borderColor"
                  borderRadius="s8"
                  paddingHorizontal="x12"
                  paddingVertical="y8"
                >
                  <TextInput
                    value={deliveryCode}
                    onChangeText={(text) => setDeliveryCode(text.replace(/\D/g, '').slice(0, 5))}
                    keyboardType="numeric"
                    maxLength={5}
                    placeholder="Código de entrega"
                    placeholderTextColor="#999"
                    style={{ fontSize: 16, color: '#333' }}
                  />
                </Box>

                {deliveryCodeAllowBypass && (
                  <Box marginTop="t8">
                    <TouchableOpacityBox onPress={() => setShowBypassReasons((prev) => !prev)}>
                      <Text preset="text12" color="primary100" fontWeightPreset="bold">
                        Não tenho o código
                      </Text>
                    </TouchableOpacityBox>

                    {showBypassReasons && (
                      <Box marginTop="t8" gap="y8">
                        {BYPASS_REASONS.map((reason) => (
                          <TouchableOpacityBox
                            key={reason.value}
                            onPress={() => setBypassReasonCode(reason.value)}
                            flexDirection="row"
                            alignItems="center"
                            gap="x12"
                            p="y12"
                            borderWidth={measure.m2}
                            borderColor={bypassReasonCode === reason.value ? 'primary100' : 'gray200'}
                            borderRadius="s12"
                            backgroundColor={bypassReasonCode === reason.value ? 'primary10' : 'white'}
                          >
                            <Box
                              width={measure.x20}
                              height={measure.y20}
                              borderRadius="s10"
                              borderWidth={measure.m2}
                              borderColor={bypassReasonCode === reason.value ? 'primary100' : 'gray400'}
                              backgroundColor={bypassReasonCode === reason.value ? 'primary100' : 'transparent'}
                              justifyContent="center"
                              alignItems="center"
                            >
                              {bypassReasonCode === reason.value && (
                                <Box width={measure.x10} height={measure.y10} borderRadius="s5" backgroundColor="white" />
                              )}
                            </Box>
                            <Text
                              preset="text14"
                              color={bypassReasonCode === reason.value ? 'primary100' : 'colorTextPrimary'}
                              fontWeightPreset={bypassReasonCode === reason.value ? 'bold' : 'regular'}
                            >
                              {reason.label}
                            </Text>
                          </TouchableOpacityBox>
                        ))}

                        {bypassReasonCode === 'OUTRO' && (
                          <Box
                            borderWidth={measure.m1}
                            borderColor="borderColor"
                            borderRadius="s8"
                            paddingHorizontal="x12"
                            paddingVertical="y8"
                          >
                            <TextInput
                              value={bypassReasonText}
                              onChangeText={setBypassReasonText}
                              placeholder="Descreva o motivo"
                              placeholderTextColor="#999"
                              style={{ fontSize: 16, color: '#333' }}
                            />
                          </Box>
                        )}
                      </Box>
                    )}
                  </Box>
                )}
              </Box>
            )}

            <Box gap="y12">
              {/* Documento */}
              {requirements.recipientIdentity !== 'HIDDEN' && (
                <Box
                  flexDirection="row"
                  justifyContent="space-between"
                  alignItems="center"
                  padding="y4"
                  borderWidth={measure.m1}
                  borderColor={safeChecklist.documento ? 'primary100' : 'borderColor'}
                  borderRadius="s12"
                  backgroundColor={safeChecklist.documento ? 'primary10' : 'white'}
                >
                  <Box flexDirection="row" alignItems="center" gap="x4">
                    <Text ml='l6' preset="text16" color="colorTextPrimary" fontWeightPreset={safeChecklist.documento ? 'bold' : 'regular'}>
                      Documento preenchido
                    </Text>
                  </Box>
                  <Box flexDirection="row" gap="y12">
                    <TouchableOpacityBox
                      // Limpa o dado real (nome + documento), nao so o flag do
                      // checklist — canFinalize le recipient.nome/numeroDocumento
                      // via validateCompletion, nao mais checklist.documento; so
                      // marcar o flag deixava a linha vermelha com "Finalizar"
                      // continuando habilitado. Mesmo padrao de
                      // TransferEtapaFinalizarColeta.
                      onPress={() => updateRecipient({ nome: '', tipoDocumento: 'RG', numeroDocumento: '' })}
                      width={measure.x44}
                      height={measure.y44}
                      borderRadius="s12"
                      borderWidth={measure.m2}
                      borderColor="redError"
                      backgroundColor={!safeChecklist.documento ? 'redError' : 'transparent'}
                      justifyContent="center"
                      alignItems="center"
                    >
                      <Text preset="text20" color={!safeChecklist.documento ? 'white' : 'redError'} fontWeightPreset="bold">×</Text>
                    </TouchableOpacityBox>
                    <TouchableOpacityBox
                      onPress={() => setEtapa(4)}
                      width={measure.x44}
                      height={measure.y44}
                      borderRadius="s12"
                      borderWidth={measure.m2}
                      borderColor="primary100"
                      backgroundColor={safeChecklist.documento ? 'primary100' : 'transparent'}
                      justifyContent="center"
                      alignItems="center"
                    >
                      <Text preset="text20" color={safeChecklist.documento ? 'white' : 'primary100'} fontWeightPreset="bold">✓</Text>
                    </TouchableOpacityBox>
                  </Box>
                </Box>
              )}

              {/* Foto */}
              {requirements.photos.mode !== 'HIDDEN' && (
                <Box
                  flexDirection="row"
                  justifyContent="space-between"
                  alignItems="center"
                  padding="y4"
                  borderWidth={measure.m1}
                  borderColor={safeChecklist.foto ? 'primary100' : 'borderColor'}
                  borderRadius="s12"
                  backgroundColor={safeChecklist.foto ? 'primary10' : 'white'}
                >
                  <Text ml='l6' preset="text16" color="colorTextPrimary" fontWeightPreset={safeChecklist.foto ? 'bold' : 'regular'}>
                    Foto tirada
                  </Text>
                  <Box flexDirection="row" gap="y12">
                    <TouchableOpacityBox
                      onPress={() => {
                        setPhotos([]);
                        updateChecklist('foto', false);
                      }}
                      width={measure.x44}
                      height={measure.y44}
                      borderRadius="s12"
                      borderWidth={measure.m2}
                      borderColor="redError"
                      backgroundColor={!safeChecklist.foto ? 'redError' : 'transparent'}
                      justifyContent="center"
                      alignItems="center"
                    >
                      <Text preset="text20" color={!safeChecklist.foto ? 'white' : 'redError'} fontWeightPreset="bold">×</Text>
                    </TouchableOpacityBox>
                    <TouchableOpacityBox
                      onPress={() => updateChecklist('foto', true)}
                      width={measure.x44}
                      height={measure.y44}
                      borderRadius="s12"
                      borderWidth={measure.m2}
                      borderColor="primary100"
                      backgroundColor={safeChecklist.foto ? 'primary100' : 'transparent'}
                      justifyContent="center"
                      alignItems="center"
                    >
                      <Text preset="text20" color={safeChecklist.foto ? 'white' : 'primary100'} fontWeightPreset="bold">✓</Text>
                    </TouchableOpacityBox>
                  </Box>
                </Box>
              )}

              {/* Assinatura */}
              {requirements.signature !== 'HIDDEN' && (
                <Box
                  flexDirection="row"
                  justifyContent="space-between"
                  alignItems="center"
                  padding="y4"
                  borderWidth={measure.m1}
                  borderColor={safeChecklist.signature ? 'primary100' : 'borderColor'}
                  borderRadius="s12"
                  backgroundColor={safeChecklist.signature ? 'primary10' : 'white'}
                >
                  <Box flexDirection="row" alignItems="center" gap="x4">
                    <Text ml='l6' preset="text16" color="colorTextPrimary" fontWeightPreset={safeChecklist.signature ? 'bold' : 'regular'}>
                      Assinatura coletada
                    </Text>
                  </Box>
                  <Box flexDirection="row" gap="y12">
                    <TouchableOpacityBox
                      onPress={() => {
                        setSignature(null);
                        updateChecklist('signature', false);
                      }}
                      width={measure.x44}
                      height={measure.y44}
                      borderRadius="s12"
                      borderWidth={measure.m2}
                      borderColor="redError"
                      backgroundColor={!safeChecklist.signature ? 'redError' : 'transparent'}
                      justifyContent="center"
                      alignItems="center"
                    >
                      <Text preset="text20" color={!safeChecklist.signature ? 'white' : 'redError'} fontWeightPreset="bold">×</Text>
                    </TouchableOpacityBox>
                    <TouchableOpacityBox
                      onPress={() => setShowSignature(true)}
                      width={measure.x44}
                      height={measure.y44}
                      borderRadius="s12"
                      borderWidth={measure.m2}
                      borderColor="primary100"
                      backgroundColor={safeChecklist.signature ? 'primary100' : 'transparent'}
                      justifyContent="center"
                      alignItems="center"
                    >
                      <Text preset="text20" color={safeChecklist.signature ? 'white' : 'primary100'} fontWeightPreset="bold">✓</Text>
                    </TouchableOpacityBox>
                  </Box>
                </Box>
              )}
            </Box>

            <Box marginTop="y12" paddingBottom="y24">
              <Button
                title={isCompleting ? 'Finalizando...' : 'Finalizar'}
                onPress={handleFinalizarWrapper}
                disabled={isCompleting || !canFinalize || paymentPending || deliveryCodePending}
                width={measure.x330}
              />
              {/* Caso oco: a empresa ocultou os quatro itens, o pedido nao tem
                  formulario proprio e nada foi registrado. Nao ha campo a citar
                  (a tela acima esta vazia), entao a mensagem vem inteira do
                  validador em vez da lista de obrigatorios. */}
              {!canFinalize && blockMessage && (
                <Text preset="text12" color="primary100" textAlign="center" marginTop="y8">
                  * {blockMessage}
                </Text>
              )}
              {!canFinalize && !blockMessage && (
                <Text preset="text12" color="primary100" textAlign="center" marginTop="y8">
                  * Obrigatório: {missing.join(', ')}
                </Text>
              )}
              {canFinalize && paymentPending && (
                <Text preset="text12" color="primary100" textAlign="center" marginTop="y8">
                  * Registre o pagamento antes de finalizar
                </Text>
              )}
              {canFinalize && !paymentPending && deliveryCodePending && (
                <Text preset="text12" color="primary100" textAlign="center" marginTop="y8">
                  {deliveryCodeInvalidOffline
                    ? `* ${CODE_INVALID_OFFLINE}`
                    : `* Informe o código de entrega${deliveryCodeAllowBypass ? ' ou o motivo' : ''} antes de finalizar`}
                </Text>
              )}
            </Box>
          </Box>
        </Box>

        {/* Modal de Assinatura */}
        <Modal
          title="Assinatura"
          isVisible={showSignature}
          onClose={() => setShowSignature(false)}
        >
          <Box paddingHorizontal="x10" paddingTop="t10" paddingBottom="y10">
            <Text preset="text16" fontWeightPreset="bold" color="colorTextPrimary" marginBottom="b10" textAlign="center">
              Assinatura
            </Text>

            <SignatureCanvas
              onClear={() => setSignature(null)}
              onSave={async (signatureUri: string) => {
                setSignature(signatureUri);
                setShowSignature(false);
                updateChecklist('signature', true);
              }}
              height={measure.y280}
              penColor="black"
              backgroundColor="white"
              preset="textParagraph"
            />
          </Box>
        </Modal>

        {/* Modal de Cobrança (quando requiresPayment = true) */}
        <Modal
          title="Registrar Pagamento"
          isVisible={showPaymentModal}
          onClose={() => setShowPaymentModal(false)}
        >
          <Box paddingHorizontal="x16" paddingTop="t16" paddingBottom="y16">
            <Text preset="text14" color="gray600" marginBottom="b12">
              Esta entrega requer pagamento. Informe o valor recebido do cliente.
            </Text>

            {service?.offerValue && (
              <Box marginBottom="b16">
                <Text preset="text12" color="gray400">
                  Valor esperado: {formatCurrency(service.offerValue, true)}
                </Text>
              </Box>
            )}

            <Box marginBottom="b16">
              <Text preset="text14" fontWeightPreset="bold" color="colorTextPrimary" marginBottom="b8">
                Valor recebido *
              </Text>
              <Box
                borderWidth={measure.m1}
                borderColor="borderColor"
                borderRadius="s8"
                paddingHorizontal="x12"
                paddingVertical="y8"
              >
                <TextInput
                  value={paymentAmount}
                  onChangeText={(text) => setPaymentAmount(formatCurrencyInput(text))}
                  keyboardType="numeric"
                  placeholder="R$ 0,00"
                  placeholderTextColor="#999"
                  style={{ fontSize: 16, color: '#333' }}
                />
              </Box>
            </Box>

            <Box marginBottom="b16">
              <Text preset="text14" fontWeightPreset="bold" color="colorTextPrimary" marginBottom="b8">
                Método de pagamento *
              </Text>
              <Box flexDirection="row" flexWrap="wrap" gap="y8">
                {PAYMENT_METHODS.map((method) => (
                  <TouchableOpacityBox
                    key={method.type}
                    onPress={() => setPaymentMethod(method.type)}
                    paddingHorizontal="x12"
                    paddingVertical="y8"
                    borderRadius="s8"
                    borderWidth={measure.m1}
                    borderColor={paymentMethod === method.type ? 'primary100' : 'borderColor'}
                    backgroundColor={paymentMethod === method.type ? 'primary10' : 'white'}
                  >
                    <Text
                      preset="text14"
                      color={paymentMethod === method.type ? 'primary100' : 'gray600'}
                      fontWeightPreset={paymentMethod === method.type ? 'bold' : 'regular'}
                    >
                      {method.label}
                    </Text>
                  </TouchableOpacityBox>
                ))}
              </Box>
            </Box>

            {showCashDebtWarning && (
              <Box
                marginBottom="b12"
                padding="y10"
                borderRadius="s8"
                borderWidth={measure.m1}
                borderColor="redError"
                backgroundColor="redError"
              >
                <Text preset="text12" color="white" fontWeightPreset="bold">
                  Atenção: dinheiro em mão
                </Text>
                <Text preset="text12" color="white" marginTop="t4">
                  {cashDebtWarningText(cashReturnDueDays)}
                </Text>
              </Box>
            )}

            <Button
              title="Confirmar Pagamento"
              onPress={handleConfirmPayment}
              disabled={!paymentAmount || !paymentMethod}
            />
          </Box>
        </Modal>
      </Box>
    </ScreenBase>
  );
}
