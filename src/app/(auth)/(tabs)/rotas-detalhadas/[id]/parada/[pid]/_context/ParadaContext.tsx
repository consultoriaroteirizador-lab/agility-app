import {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  ReactNode,
  useEffect,
} from 'react';

import { useQueryClient } from '@tanstack/react-query';

import { ServiceFlowTheme } from '@/components';
import { useFindOneAddress } from '@/domain/agility/address/useCase';
import { useGetMe } from '@/domain/agility/driver/useCase';
import type { FormGroupResponse } from '@/domain/agility/form-group/dto/form-group.response';
import { formGroupService } from '@/domain/agility/form-group/formGroupService';
import { FormEntityType } from '@/domain/agility/form-group-answer/dto/create-form-group-answer.request';
import { useCreateFormGroupAnswer } from '@/domain/agility/form-group-answer/useCase/useCreateFormGroupAnswer';
import { PaymentMethodType, ServiceStatus, ServiceType } from '@/domain/agility/service/dto/types';
import { hasPickupLines } from '@/domain/agility/service/serviceLines';
import { serviceService } from '@/domain/agility/service/serviceService';
import { useFindOneService, useFindServicesByRoutingId } from '@/domain/agility/service/useCase';
import { KEY_FORM_GROUPS } from '@/domain/queryKeys';
import { runOrQueue } from '@/services/offline/runOrQueue';
import { useQueueRouteAction } from '@/services/offline/useQueueRouteAction';
import { clearParadaDraft } from '@/services/storage/paradaDraftStorage';

import { resolveParadaAtendidaElegivel, resolvePedidosDaParada } from '../../../_utils';
import { useStopStatus } from '../_hooks/useStopStatus';
import { resolveCompanyRules } from '../_utils/companyRules';

import { fetchComCache } from './fetchComCache';
import type { FormState, ParadaContextValue } from './paradaContext.types';
import { useParadaEvidencia } from './useParadaEvidencia';
import { useParadaLinhas } from './useParadaLinhas';
import { useParadaRascunho } from './useParadaRascunho';
import { useParadaRascunhoAutoSave } from './useParadaRascunhoAutoSave';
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

export function ParadaProvider({ children, serviceId, rotaId }: ParadaProviderProps) {
  const queryClient = useQueryClient();
  // Buscar dados do serviço
  const { service, isLoading, isError, isRefetching: isServiceRefetching } = useFindOneService(serviceId);

  // TRANSFER: serviço ponto-a-ponto (origem A → destino B). O wizard tem 2 pernas.
  const isTransfer = service?.serviceType === ServiceType.TRANSFER;

  // Fallback de endereço (quando backend não retorna embedded)
  const embeddedAddress = service?.address ?? null;
  const shouldFetchAddress = !embeddedAddress && !!service?.addressId;
  const { address: fetchedAddress } = useFindOneAddress(
    shouldFetchAddress ? service?.addressId || null : null
  );

  // ── Gating de início de parada (regras configuráveis por empresa) ─────────
  // Backend é a fonte de verdade; aqui apenas desabilitamos os botões e
  // mostramos um toast antecipando a rejeição (UX). Lê os flags de `me`.
  // `useGetMe` (GET /drivers/me) resolve o motorista logado seja ele funcionário
  // ou terceirizado — o antigo useGetProfile (/collaborators/profile) 404ava para
  // terceirizado e apagava a regra operacional para ele.
  const { me } = useGetMe();
  // Opt-out: mesma semântica do backend. Perfil ainda não carregado (rede ruim,
  // primeiro render) NÃO pode desligar a regra — na dúvida, ela vale.
  // `useMemo` (não só o objeto em si): sem isso `rules` — e `completionRequirements`
  // dentro dele — ganham identidade nova A CADA RENDER, e todo `useMemo` rio abaixo
  // que lista `requirements`/`completionRequirements` nas deps (SharedEtapaDados,
  // useServiceCompletion, TransferEtapaFinalizarColeta) nunca bate o cache — a
  // memoização inteira fica decorativa.
  const rules = useMemo(() => resolveCompanyRules(me?.companyFeatures), [me?.companyFeatures]);
  const { services: routeServices } = useFindServicesByRoutingId(service?.routingId || rotaId || '');
  const stopGate = useStopStatus({
    service: service ?? null,
    allServices: routeServices,
    currentServiceId: serviceId,
    enforceSingleActiveStop: rules.enforceSingleActiveStop,
    enforceStopOrder: rules.enforceStopOrder,
  });
  const canStartService = stopGate.canStartService;
  const startBlockReason = stopGate.startBlockReason;

  // Pedidos da MESMA PARADA que o serviço corrente — MESMA função
  // (`resolvePedidosDaParada`) que a tela do índice de notas usa, para as duas
  // concordarem sobre o que é "uma parada" (mesmo motivo do `stopGate` acima,
  // que já agrupa por vizinhança para o gate de "uma por vez"/ordem).
  const pedidosDaParada = useMemo(
    () => resolvePedidosDaParada(routeServices, serviceId),
    [routeServices, serviceId],
  );

  // A PARADA está atendida quando QUALQUER nota dela chegou (IN_ATTENDANCE) ou
  // passou disso (Camada 3, §3 da spec: chegada é da PORTA, não de cada nota)
  // **E** o grupo é ELEGÍVEL para esse gate (`resolveParadaAtendidaElegivel`,
  // que por baixo já filtra por `resolveTemEtapaPropriaAntesDoAtendimento` —
  // todas as notas DELIVERY).
  //
  // O filtro de elegibilidade (revisão 3) é obrigatório: sem ele, um grupo
  // misto (DELIVERY+SERVICE, mesmo sentido `D` em `stopKeyOf`) vazava a
  // chegada por PORTA para uma nota que ainda não tinha entrado em atendimento
  // de verdade — a nota SERVICE entra em atendimento pelo próprio pré-passo de
  // equipamento, `isParadaAtendida` virava `true`, e a nota DELIVERY do MESMO
  // grupo pulava `EtapaInicial` (`entrega/index.tsx`) sem NUNCA disparar seu
  // próprio `start-attendance` — o índice também já recusa esse grupo
  // (`mostraBlocoDeChegada`/`handleOpenNota` em `parada/[pid]/index.tsx` usam
  // o MESMO `resolveTemEtapaPropriaAntesDoAtendimento`), então a nota fazia
  // toda a conferência com o backend ainda em PENDING. Índice e fluxo têm que
  // concordar sobre elegibilidade usando o MESMO predicado — se um recuar e o
  // outro não, a nota atravessa a etapa 1 sem chegada real.
  //
  // EXPOSTO AO LADO de `isServiceStarted` (abaixo), NÃO no lugar dele — revisão
  // do Task 2 (findings 1 e 3): redefinir `isServiceStarted` globalmente para
  // este valor vazou a semântica de "porta" para consumidores que perguntam
  // sobre o SERVIÇO, não a parada:
  //   - com a rota vazia/offline (cold start, deep link, `routingId` zerado por
  //     CANCEL_ORDER/RETURN_TO_POOL), `pedidosDaParada` cai para `[]` e
  //     `isParadaAtendida` mentia `false` mesmo com o serviço já IN_ATTENDANCE
  //     — reabria `EtapaInicial` até numa parada de 1 nota;
  //   - `service/index.tsx` usa `isServiceStarted` para o pré-check de
  //     equipamento (`!isServiceStarted && needsMaterialCheck`), que é "antes
  //     do motorista iniciar ESTE serviço", não "antes da porta ser atendida"
  //     — com o valor da parada (sem o filtro de elegibilidade), notas 2..N de
  //     um grupo D (DELIVERY+SERVICE) pulariam a conferência de equipamento.
  // Só `entrega/index.tsx` (o único lugar onde a chegada por PORTA faz
  // sentido) combina `isServiceStarted` com `isParadaAtendida` — ver
  // comentário lá.
  const isParadaAtendida = resolveParadaAtendidaElegivel(pedidosDaParada);

  const queueRouteAction = useQueueRouteAction();

  // Hook para criar form group answers
  const createFormGroupAnswerMutation = useCreateFormGroupAnswer();

  // Estado da etapa
  const [etapa, setEtapa] = useState(1);
  const [delivered, setDelivered] = useState(false);

  // `arrived` é derivado do status do backend — nunca fonte de verdade local.
  // O botão "Estou aqui" chama /services/:id/start-attendance, que move o serviço
  // para IN_ATTENDANCE; o refetch propaga aqui e `arrived` vira true. O fluxo de
  // etapas (confirmação, recebedor, finalização) só abre quando EM ATENDIMENTO —
  // IN_PROGRESS é apenas "a caminho" e não deve abrir o fluxo.
  const isServiceStartedRaw = !!(service && (service.status === ServiceStatus.IN_ATTENDANCE || service.isInAttendance === true));
  const arrived = isServiceStartedRaw;
  const setArrived = useCallback((_value: boolean) => {
    if (__DEV__) {
      console.warn('[ParadaContext] setArrived is a no-op — derive from service.startDate / status instead.');
    }
  }, []);

  // Modais e estados de UI
  const [showNavigation, setShowNavigation] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<Map<number, { loaded: number; total: number; percentage: number }>>(new Map());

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

  // Estado do formulário dinâmico
  const [formState, setFormState] = useState<FormState>({
    formGroups: [],
    formAnswersMap: {},
    formCompleted: false,
    loading: false,
  });

  // `isServiceStarted` volta a ser SÓ deste serviço (revisão do Task 2, findings
  // 1/3) — mesma fonte de verdade que `arrived`, como sempre foi. Continua
  // sendo o que os outros 4 consumidores (coleta/service/transfer e os
  // handleBack de *Confirmacao) esperam. A pergunta "a PORTA chegou" é
  // `isParadaAtendida`, acima, exposta separadamente.
  const isServiceStarted = isServiceStartedRaw;

  // Efeito para ajustar etapa baseado no status do serviço.
  // `arrived` é derivado — nada de setArrived aqui.
  useEffect(() => {
    // TRANSFER controla a navegação por perna manualmente (a chegada na origem/destino
    // é um passo de UI, não derivado do status) — não auto-avança.
    if (!isTransfer && isServiceStarted && etapa === 1) {
      setEtapa(2);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isServiceStarted]);

  const {
    linesState, fetchLines, checkLine,
    checkCompleted, setCheckCompleted, completeCheck,
    returnCheckCompleted, completeReturnCheck,
    linesFetchedRef, resetLinhas,
  } = useParadaLinhas({ serviceId, rotaId, service, queryClient, queueRouteAction });

  const {
    recipient, setRecipient, updateRecipient, resetRecipient,
    photos, setPhotos, signature, setSignatureState, setSignature, addFoto, removeFoto,
    showSignature, setShowSignature,
    checklist, setChecklist, updateChecklist,
    observation, setObservation,
    skipNextRecipientAutofillRef, limparEvidencia, resetEvidencia,
  } = useParadaEvidencia({ service });

  // Funções de navegação de etapa
  const goToNextStep = useCallback(() => {
    setEtapa((prev) => Math.min(prev + 1, 5));
  }, []);

  const goToPreviousStep = useCallback(() => {
    setEtapa((prev) => Math.max(prev - 1, 1));
  }, []);

  // `hasReturn`: esta parada tem coleta/devolução no mesmo stop. Fonte de verdade é a
  // flag do backend; como fallback, inferimos da presença de linhas direction=PICKUP.
  const hasReturn = !!(service?.hasReturn || hasPickupLines(service));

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

  // Endereço efetivo é leg-aware no TRANSFER: origem na perna de coleta, destino na
  // perna de entrega. Nos demais tipos, é o endereço único do serviço.
  const effectiveAddress = isTransfer
    ? ((transferLeg === 'pickup' ? service?.pickupAddress : service?.deliveryAddress) ?? null)
    : (embeddedAddress ?? fetchedAddress ?? null);

  // Formulário dinâmico - se o service tem formGroups
  const hasFormGroups = !!(service?.formGroupIds && service.formGroupIds.length > 0);

  // Buscar form groups do service
  const fetchFormGroups = useCallback(async () => {
    const ids = service?.formGroupIds;
    if (!ids || ids.length === 0) return;

    setFormState(prev => ({ ...prev, loading: true }));
    try {
      const groups: FormGroupResponse[] = [];
      for (const id of ids) {
        const response = await fetchComCache(queryClient, [KEY_FORM_GROUPS, id], () => formGroupService.findOne(id));
        if (response.result) {
          groups.push(response.result);
        }
      }
      setFormState(prev => ({ ...prev, formGroups: groups, loading: false }));
    } catch (error) {
      console.error('Error fetching form groups:', error);
      setFormState(prev => ({ ...prev, loading: false }));
    }
  }, [service?.formGroupIds, queryClient]);

  // Atualizar resposta de uma pergunta
  const setFormAnswer = useCallback((questionId: string, value: string | string[]) => {
    setFormState(prev => ({
      ...prev,
      formAnswersMap: { ...prev.formAnswersMap, [questionId]: value },
    }));
  }, []);

  // Enviar respostas do formulário
  const submitFormAnswers = useCallback(async () => {
    if (!service?.id || !service?.formGroupIds) return;

    const formGroups = formState.formGroups;
    for (const fg of formGroups) {
      const formAnswers = fg.forms.map(form => ({
        formId: form.id,
        answers: form.questions
          .map(q => ({
            questionId: q.id,
            value: formState.formAnswersMap[q.id] ?? '',
          }))
          .filter(a => a.value !== '' && !(Array.isArray(a.value) && a.value.length === 0)),
      })).filter(fa => fa.answers.length > 0);

      if (formAnswers.length > 0) {
        const answer = {
          formGroupId: fg.id,
          respondedAt: new Date().toISOString(),
          entityType: FormEntityType.SERVICE,
          entityId: service.id,
          formAnswers,
        };
        // Sem rede (ou caiu por rede): a resposta vai para a fila com o mesmo corpo e o wizard segue. O id da ação
        // vai no POST (clientActionId) e é o id do item da fila: se o POST gravou e a resposta se perdeu, o back
        // reconhece a repetição em vez de criar uma segunda resposta.
        await runOrQueue(
          id => createFormGroupAnswerMutation.createFormGroupAnswer({ ...answer, clientActionId: id }),
          id => queueRouteAction({ id, kind: 'FORM_ANSWER', routingId: rotaId, serviceId: service.id, payload: { ...answer }, occurredAt: answer.respondedAt }),
          rotaId,
        );
      }
    }

    setFormState(prev => ({ ...prev, formCompleted: true }));
  }, [service?.id, formState.formGroups, formState.formAnswersMap, createFormGroupAnswerMutation, queueRouteAction, rotaId]);

  // Auto-fetch form groups quando service carregar com formGroupIds
  useEffect(() => {
    if (service?.formGroupIds && service.formGroupIds.length > 0 && formState.formGroups.length === 0 && !formState.loading) {
      fetchFormGroups();
    }
  }, [service?.formGroupIds]);

  // Status terminal => não persistir nem hidratar nada (e limpar resíduo local).
  const isTerminalStatus =
    service?.status === ServiceStatus.COMPLETED ||
    service?.status === ServiceStatus.FAILED ||
    service?.status === ServiceStatus.CANCELED;

  // Persistência do rascunho: hidratação e retomada (o auto-save vem depois do upload incremental).
  const { hydratedRef, saveBackendDraft } = useParadaRascunho({
    serviceId,
    service,
    isServiceRefetching,
    isServiceStartedRaw,
    isTransfer,
    isTerminalStatus,
    linesFetchedRef,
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

  useParadaUploadIncremental({ serviceId, rotaId, isTerminalStatus, photos, setPhotos, signature, setSignatureState });

  useParadaRascunhoAutoSave({
    serviceId,
    hydratedRef,
    saveBackendDraft,
    isTerminalStatus,
    finalizing,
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

  // Função de reset
  const resetState = useCallback(() => {
    setEtapa(1);
    setDelivered(false);
    setShowNavigation(false);
    setShowSuccess(false);
    setFinalizing(false);
    setUploadProgress(new Map());
    setPaymentAmount('');
    setPaymentMethod(null);
    setShowPaymentModal(false);
    setDeliveryCode('');
    setBypassReasonCode(null);
    setBypassReasonText('');
    setPickupCode('');
    setPickupBypassReasonCode(null);
    setPickupBypassReasonText('');
    setFormState({
      formGroups: [],
      formAnswersMap: {},
      formCompleted: false,
      loading: false,
    });
    resetTransfer();
    resetEvidencia();
    resetLinhas();
    // Limpa o draft local e o do backend (best-effort).
    if (serviceId) {
      void clearParadaDraft(serviceId);
      void serviceService.clearDraft(serviceId).catch(() => {});
    }
  }, [serviceId, resetTransfer, resetEvidencia, resetLinhas]);

  // Reset payment state quando o serviceId mudar — evita carregar valores da parada anterior
  useEffect(() => {
    setShowPaymentModal(false);
    setPaymentAmount('');
    setPaymentMethod(null);
    setDeliveryCode('');
    setBypassReasonCode(null);
    setBypassReasonText('');
    setPickupCode('');
    setPickupBypassReasonCode(null);
    setPickupBypassReasonText('');
  }, [serviceId]);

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
