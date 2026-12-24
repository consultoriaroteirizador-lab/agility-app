import { createContext, useCallback, useContext, type ReactNode } from 'react';

import { useQueryClient } from '@tanstack/react-query';

import { ServiceFlowTheme } from '@/components';
import { serviceService } from '@/domain/agility/service/serviceService';
import { useQueueRouteAction } from '@/services/offline/useQueueRouteAction';
import { clearParadaDraft } from '@/services/storage/paradaDraftStorage';

import type { ParadaContextValue } from './paradaContext.types';
import { useParadaCobranca, useZerarCobrancaAoTrocarDeParada } from './useParadaCobranca';
import { useParadaEvidencia } from './useParadaEvidencia';
import { useParadaFluxo } from './useParadaFluxo';
import { useParadaFormulario } from './useParadaFormulario';
import { useParadaLinhas } from './useParadaLinhas';
import { useParadaRascunho } from './useParadaRascunho';
import { useParadaRascunhoAutoSave } from './useParadaRascunhoAutoSave';
import { useParadaServico } from './useParadaServico';
import { useParadaTransfer } from './useParadaTransfer';
import { useParadaUploadIncremental } from './useParadaUploadIncremental';

// Os tipos moram em `paradaContext.types.ts`; as telas continuam importando daqui.
export type { ChecklistState, FormState, PickupEvidence, RecipientData, RecipientType } from './paradaContext.types';

const ParadaContext = createContext<ParadaContextValue | null>(null);

interface ParadaProviderProps {
  children: ReactNode;
  serviceId: string;
  rotaId: string;
}

/**
 * Estado da parada aberta, composto de hooks por assunto (`_context/useParada*`).
 *
 * A ORDEM DAS CHAMADAS É A ORDEM DOS EFEITOS, e é a mesma de quando tudo morava aqui:
 *   1 auto-avanço da etapa (fluxo) · 2 linhas do serviço · 3 autofill do nome · 4 checklist derivado ·
 *   5 busca do formulário · 6 reset da ref da hidratação por serviceId · 7 hidratação do rascunho · 8 retomada pós-confirmação ·
 *   9 upload das fotos · 10 upload da assinatura · 11 auto-save do rascunho · 12 reset da cobrança por serviceId.
 * Efeitos do mesmo commit rodam na ordem de declaração; um reset declarado depois de quem enche uma ref já apagou o
 * que ela tinha (memória `efeito-reset-apaga-ref-no-mesmo-commit`). Não reordene sem conferir.
 *
 * `'use no memo'`: antes da quebra o provider ficava fora do React Compiler (ver `useParadaServico`).
 */
export function ParadaProvider({ children, serviceId, rotaId }: ParadaProviderProps) {
  'use no memo';
  const queryClient = useQueryClient();
  const {
    service,
    isLoading,
    isError,
    isServiceRefetching,
    isTransfer,
    embeddedAddress,
    fetchedAddress,
    rules,
    canStartService,
    startBlockReason,
    pedidosDaParada,
    isParadaAtendida,
    isServiceStartedRaw,
    isTerminalStatus,
    hasReturn,
  } = useParadaServico({ serviceId, rotaId });
  const queueRouteAction = useQueueRouteAction();

  // Efeito 1.
  const {
    etapa, setEtapa, goToNextStep, goToPreviousStep,
    arrived, setArrived, delivered, setDelivered,
    showNavigation, setShowNavigation, showSuccess, setShowSuccess,
    finalizing, setFinalizing, uploadProgress, setUploadProgress,
    resetFluxo,
  } = useParadaFluxo({ isTransfer, isServiceStartedRaw });

  // Efeito 2.
  const {
    linesState, fetchLines, checkLine,
    checkCompleted, setCheckCompleted, completeCheck,
    returnCheckCompleted, completeReturnCheck,
    resetLinhas,
  } = useParadaLinhas({ serviceId, rotaId, service, queryClient, queueRouteAction });

  // Efeitos 3 e 4.
  const {
    recipient, setRecipient, updateRecipient, resetRecipient,
    photos, setPhotos, signature, setSignatureState, setSignature, addFoto, removeFoto,
    showSignature, setShowSignature,
    checklist, setChecklist, updateChecklist,
    observation, setObservation,
    skipNextRecipientAutofillRef, limparEvidencia, resetEvidencia,
  } = useParadaEvidencia({ service });

  // Efeito 5.
  const {
    formState, setFormState, hasFormGroups,
    fetchFormGroups, setFormAnswer, submitFormAnswers,
    resetFormulario,
  } = useParadaFormulario({ service, rotaId, queryClient, queueRouteAction });

  // Sem efeito aqui: o reset por serviceId é o efeito 12, no fim.
  const {
    showPaymentModal, setShowPaymentModal, paymentAmount, setPaymentAmount, paymentMethod, setPaymentMethod,
    deliveryCode, setDeliveryCode, bypassReasonCode, setBypassReasonCode, bypassReasonText, setBypassReasonText,
    pickupCode, setPickupCode, pickupBypassReasonCode, setPickupBypassReasonCode,
    pickupBypassReasonText, setPickupBypassReasonText,
    zerarCobrancaECodigos,
  } = useParadaCobranca();

  // Sem efeito.
  const {
    transferLeg, setTransferLeg, pickupDone, setPickupDone, pickupEvidence, setPickupEvidence,
    commitPickupLeg, resetTransfer,
  } = useParadaTransfer({
    recipient,
    photos,
    signature,
    observation,
    limparEvidencia,
    setCheckCompleted,
    setDelivered,
    setEtapa,
  });

  // Efeitos 6, 7 e 8.
  const { hydratedRef, linhaDeBaseRef, hidratacao, saveBackendDraft } = useParadaRascunho({
    serviceId,
    service,
    isServiceRefetching,
    isServiceStartedRaw,
    isTransfer,
    isTerminalStatus,
    skipNextRecipientAutofillRef,
    setRecipient,
    setObservation,
    setChecklist,
    setPhotos,
    setSignatureState,
    setPaymentAmount,
    setPaymentMethod,
    setEtapa,
    setDelivered,
    setFormState,
    setTransferLeg,
    setPickupDone,
    setPickupEvidence,
  });

  // Efeitos 9 e 10.
  useParadaUploadIncremental({ serviceId, rotaId, isTerminalStatus, photos, setPhotos, signature, setSignatureState });

  // Efeito 11.
  useParadaRascunhoAutoSave({
    serviceId,
    hydratedRef,
    linhaDeBaseRef,
    hidratacao,
    saveBackendDraft,
    isTerminalStatus,
    finalizing,
    showSuccess,
    recipient,
    observation,
    photos,
    signature,
    paymentAmount,
    paymentMethod,
    etapa,
    checklist,
    formAnswersMap: formState.formAnswersMap,
    isTransfer,
    transferLeg,
    pickupDone,
    pickupEvidence,
  });

  // `isServiceStarted` volta a ser SÓ deste serviço (revisão do Task 2, findings
  // 1/3) — mesma fonte de verdade que `arrived`, como sempre foi. Continua
  // sendo o que os outros 4 consumidores (coleta/service/transfer e os
  // handleBack de *Confirmacao) esperam. A pergunta "a PORTA chegou" é
  // `isParadaAtendida` (ver `useParadaServico`), exposta separadamente.
  const isServiceStarted = isServiceStartedRaw;

  // Endereço efetivo é leg-aware no TRANSFER: origem na perna de coleta, destino na
  // perna de entrega. Nos demais tipos, é o endereço único do serviço.
  const effectiveAddress = isTransfer
    ? ((transferLeg === 'pickup' ? service?.pickupAddress : service?.deliveryAddress) ?? null)
    : (embeddedAddress ?? fetchedAddress ?? null);

  // Função de reset: cada hook zera o que é dele (todos os setters no mesmo handler, então o React junta tudo num
  // render só, como antes).
  const resetState = useCallback(() => {
    resetFluxo();
    resetEvidencia();
    resetLinhas();
    resetTransfer();
    zerarCobrancaECodigos();
    resetFormulario();
    // Limpa o draft local e o do backend (best-effort).
    if (serviceId) {
      void clearParadaDraft(serviceId);
      void serviceService.clearDraft(serviceId).catch(() => {});
    }
    // Os resets são estáveis (`useCallback` sem dependências): na prática só `serviceId` muda a identidade, como antes.
  }, [serviceId, resetFluxo, resetEvidencia, resetLinhas, resetTransfer, zerarCobrancaECodigos, resetFormulario]);

  // Efeito 12.
  useZerarCobrancaAoTrocarDeParada(serviceId, zerarCobrancaECodigos);

  const value: ParadaContextValue = {
    // Dados do serviço
    service,
    effectiveAddress,
    isLoading,
    serviceError: isError,

    // IDs
    rotaId,
    serviceId,

    // Pedidos da parada (Camada 2/3)
    pedidosDaParada,

    // Estado da etapa
    etapa,
    setEtapa,
    goToNextStep,
    goToPreviousStep,

    // Flags de estado
    arrived,
    setArrived,
    delivered,
    setDelivered,

    // Dados do recipient
    recipient,
    updateRecipient,
    resetRecipient,

    // Mídia
    photos,
    signature,
    addFoto,
    removeFoto,
    setPhotos,
    setSignature,

    // Estados de modais de mídia
    showSignature,
    setShowSignature,

    // Checklist
    checklist,
    updateChecklist,

    // Observação
    observation,
    setObservation,

    // Navegação modal
    showNavigation,
    setShowNavigation,

    // Estado de sucesso
    showSuccess,
    setShowSuccess,

    // Estado de finalização
    finalizing,
    setFinalizing,

    // Upload progress
    uploadProgress,
    setUploadProgress,

    // Linhas e a conferência delas
    linesState,
    fetchLines,
    checkLine,
    checkCompleted,
    completeCheck,

    // Coleta de retorno
    hasReturn,
    returnCheckCompleted,
    completeReturnCheck,

    // TRANSFER
    isTransfer,
    transferLeg,
    setTransferLeg,
    pickupDone,
    pickupEvidence,
    commitPickupLeg,

    // Gating de início de parada (regras configuráveis da empresa)
    canStartService,
    startBlockReason,
    completionRequirements: rules.completionRequirements,
    recipientRelations: rules.recipientRelations,

    // Utilitários
    isServiceStarted: !!isServiceStarted,
    isParadaAtendida,
    resetState,

    // Pagamento (cobrança na entrega)
    showPaymentModal,
    setShowPaymentModal,
    paymentAmount,
    setPaymentAmount,
    paymentMethod,
    setPaymentMethod,

    // Código de confirmação de entrega
    deliveryCode,
    setDeliveryCode,
    bypassReasonCode,
    setBypassReasonCode,
    bypassReasonText,
    setBypassReasonText,

    // Código de confirmação de retirada
    pickupCode,
    setPickupCode,
    pickupBypassReasonCode,
    setPickupBypassReasonCode,
    pickupBypassReasonText,
    setPickupBypassReasonText,

    // Formulário dinâmico
    formGroups: formState.formGroups,
    formAnswersMap: formState.formAnswersMap,
    formCompleted: formState.formCompleted,
    hasFormGroups,
    formLoading: formState.loading,
    fetchFormGroups,
    setFormAnswer,
    submitFormAnswers,
  };

  return (
    <ParadaContext.Provider value={value}>
      {/* Nota de SERVIÇO pinta as ações de laranja — ver `ServiceFlowTheme`. */}
      <ServiceFlowTheme serviceType={service?.serviceType}>{children}</ServiceFlowTheme>
    </ParadaContext.Provider>
  );
}

export function useParada() {
  const context = useContext(ParadaContext);
  if (!context) {
    throw new Error('useParada deve ser usado dentro de um ParadaProvider');
  }
  return context;
}
