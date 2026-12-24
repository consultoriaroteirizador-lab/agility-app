import { useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';

import type * as ImagePicker from 'expo-image-picker';

import { formAnsweredOnServer } from '@/domain/agility/form-group-answer/formAnswered';
import type { ServiceDraftData } from '@/domain/agility/service/dto';
import type { PaymentMethodType } from '@/domain/agility/service/dto/types';
import { serviceService } from '@/domain/agility/service/serviceService';
import { useGetServiceDraft, useSaveServiceDraft, type useFindOneService } from '@/domain/agility/service/useCase';
import { clearParadaDraft, loadParadaDraft } from '@/services/storage/paradaDraftStorage';

import { deliveredFromDraftEtapa, descartarRascunhoDeOutraTentativa, etapaRestauradaDoRascunho, serviceProntoParaHidratar } from '../_utils/draftResume';
import { draftToPickupEvidence, draftToRecipient } from '../_utils/paradaDraftMapping';

import type { ChecklistState, FormState, PickupEvidence, RecipientData } from './paradaContext.types';

type Setter<T> = Dispatch<SetStateAction<T>>;

interface UseParadaRascunhoParams {
  serviceId: string;
  service: ReturnType<typeof useFindOneService>['service'];
  isServiceRefetching: boolean;
  isServiceStartedRaw: boolean;
  isTransfer: boolean;
  isTerminalStatus: boolean;
  /** Ref do `useParadaEvidencia`: a hidratação a liga para o autofill do nome não apagar o nome restaurado. */
  skipNextRecipientAutofillRef: MutableRefObject<boolean>;
  setRecipient: Setter<RecipientData>;
  setObservation: Setter<string>;
  setChecklist: Setter<ChecklistState>;
  setPhotos: Setter<ImagePicker.ImagePickerAsset[]>;
  setSignatureState: Setter<string | null>;
  setPaymentAmount: Setter<string>;
  setPaymentMethod: Setter<PaymentMethodType | null>;
  setEtapa: Setter<number>;
  setDelivered: Setter<boolean>;
  setFormState: Setter<FormState>;
  setTransferLeg: Setter<'pickup' | 'delivery'>;
  setPickupDone: Setter<boolean>;
  setPickupEvidence: Setter<PickupEvidence | null>;
}

// ========================================================================
// Persistência do draft (in-progress evidence) — backend é fonte de verdade,
// AsyncStorage é cache local para hidratação sem flicker.
//
// O auto-save mora em `useParadaRascunhoAutoSave`: entre a hidratação e ele rodam
// os efeitos de upload incremental (`useParadaUploadIncremental`). O provider chama
// os três nessa ordem, a mesma ordem dos efeitos antes da quebra em hooks.
// `'use no memo'`: ver `useParadaServico`.
// ========================================================================

/**
 * Hidratação do rascunho (1x por serviceId) e a retomada depois da confirmação. Os setters que vêm de fora entram
 * nas dependências só porque vêm de fora: são estáveis, então os efeitos rodam exatamente quando rodavam.
 */
export function useParadaRascunho({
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
}: UseParadaRascunhoParams) {
  'use no memo';
  const {
    draft: backendDraft,
    draftUpdatedAt: backendDraftUpdatedAt,
    isFetched: backendDraftFetched,
  } = useGetServiceDraft(serviceId);
  const { saveDraft: saveBackendDraft } = useSaveServiceDraft();

  // hydratedRef === serviceId quando aquele serviceId já foi hidratado nesta sessão.
  // Garante que (a) só hidratamos uma vez por troca de parada e
  //            (b) edições do usuário após hidratação não são sobrescritas.
  const hydratedRef = useRef<string | null>(null);
  // serviceId cujo estado restaurado é o rascunho que o servidor já tem (ver `useParadaRascunhoAutoSave`).
  const linhaDeBaseRef = useRef<string | null>(null);
  // Conta as hidratações. Sobe junto com os setters do restaurado (mesmo render), e o auto-save depende dele: sem
  // isso, uma hidratação que não muda nenhum estado (nada a restaurar) não rodava o auto-save, e a linha de base
  // ficava para a primeira edição do motorista, que não era gravada.
  const [hidratacao, setHidratacao] = useState(0);

  // serviceId cuja hidratação voltou numa etapa posterior à confirmação (ver `draftResume`).
  // Guarda o id, e não um booleano, para não precisar de reset por serviceId.
  const [retomadaPosConfirmacao, setRetomadaPosConfirmacao] = useState<string | null>(null);

  // Reset do flag de hidratação quando o serviceId muda.
  useEffect(() => {
    hydratedRef.current = null;
  }, [serviceId]);

  // Hidratação: roda 1x por serviceId, quando o draft do backend já chegou (ou falhou).
  useEffect(() => {
    if (!serviceId || !backendDraftFetched) return;
    if (hydratedRef.current === serviceId) return;
    // A etapa a restaurar depende do status do pedido: espera o serviço fresco
    // (cache velho com refetch em voo limitaria a etapa por um status defasado).
    if (!serviceProntoParaHidratar({ service, isRefetching: isServiceRefetching })) return;

    let cancelled = false;
    const run = async () => {
      if (isTerminalStatus) {
        await clearParadaDraft(serviceId);
        hydratedRef.current = serviceId;
        return;
      }

      const localDraft = await loadParadaDraft(serviceId);
      if (cancelled) return;

      const backendTs = backendDraftUpdatedAt ? new Date(backendDraftUpdatedAt).getTime() : 0;
      const localTs = localDraft?.localUpdatedAt ?? 0;

      // Last-write-wins: prefer the most recent. Em empate, preferir o local
      // (que reflete edições do usuário ainda não sincronizadas com o backend).
      let chosen: ServiceDraftData | null = null;
      if (backendDraft && backendTs > localTs) {
        chosen = backendDraft;
      } else if (localDraft) {
        chosen = localDraft;
      } else if (backendDraft) {
        chosen = backendDraft;
      }

      // Rascunho de tentativa que já acabou (pedido de volta à fila): não restaura NADA e
      // apaga do aparelho e do servidor, senão recebedor, fotos e assinatura voltam.
      if (
        chosen &&
        (await descartarRascunhoDeOutraTentativa(
          serviceId,
          { serviceType: service?.serviceType, status: service?.status, isInAttendance: service?.isInAttendance, etapa: chosen.etapa },
          { clearLocal: clearParadaDraft, clearRemote: (sid) => serviceService.clearDraft(sid) },
        ))
      ) {
        chosen = null;
      }
      if (cancelled) return;

      if (chosen) {
        if (chosen.recipient) {
          skipNextRecipientAutofillRef.current = true;
          setRecipient(draftToRecipient(chosen.recipient));
        }
        if (chosen.observation !== undefined) setObservation(chosen.observation);
        if (chosen.checklist) {
          setChecklist(prev => ({ ...prev, ...chosen.checklist }));
        }
        if (chosen.photoUrls && chosen.photoUrls.length > 0) {
          // `uri` = presigned (carrega no <Image>); `__s3Url` = chave (persistência/submissão).
          const signed = chosen.photoUrlsSigned;
          const restored = chosen.photoUrls.map((key, i) => ({
            uri: signed?.[i] ?? key,
            width: 0,
            height: 0,
            type: 'image',
            __s3Url: key,
            __uploadStatus: 'uploaded',
            __localUri: signed?.[i] ?? key,
          })) as unknown as ImagePicker.ImagePickerAsset[];
          setPhotos(restored);
        }
        if (chosen.signatureUrl) setSignatureState(chosen.signatureUrl);
        if (chosen.paymentAmountCents !== undefined && chosen.paymentAmountCents > 0) {
          // Re-format cents back into the BRL-masked string the UI expects.
          const reais = (chosen.paymentAmountCents / 100).toFixed(2).replace('.', ',');
          setPaymentAmount(`R$ ${reais}`);
        }
        if (chosen.paymentMethod) setPaymentMethod(chosen.paymentMethod as PaymentMethodType);
        if (chosen.etapa) {
          // Pedido fora de atendimento não retoma etapa adiantada (resíduo de tentativa anterior).
          const etapaRestaurada = etapaRestauradaDoRascunho({
            etapa: chosen.etapa,
            emAtendimento: isServiceStartedRaw,
            isTransfer,
          });
          setEtapa(etapaRestaurada);
          // Etapa ≥ 3 só existe depois da confirmação; sem isto as telas de check
          // (que exigem `delivered`) eram puladas ao recarregar o app.
          if (deliveredFromDraftEtapa(etapaRestaurada)) {
            setDelivered(true);
            setRetomadaPosConfirmacao(serviceId);
          }
        }
        if (chosen.formAnswers && Object.keys(chosen.formAnswers).length > 0) {
          setFormState(prev => ({
            ...prev,
            formAnswersMap: { ...prev.formAnswersMap, ...chosen.formAnswers },
          }));
        }
        // TRANSFER: restaura a perna do wizard + snapshot da evidência da origem.
        if (chosen.transferLeg) setTransferLeg(chosen.transferLeg);
        if (chosen.pickupDone) setPickupDone(true);
        const restoredPickupEvidence = draftToPickupEvidence(chosen.pickupEvidence);
        if (restoredPickupEvidence) {
          setPickupEvidence(restoredPickupEvidence);
        }
      }

      // Só o rascunho local mais novo que o do servidor (editado sem rede) precisa subir de novo.
      linhaDeBaseRef.current = chosen && chosen === localDraft ? null : serviceId;
      hydratedRef.current = serviceId;
      setHidratacao((n) => n + 1);
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [
    serviceId,
    backendDraftFetched,
    backendDraft,
    backendDraftUpdatedAt,
    isTerminalStatus,
    service,
    isServiceRefetching,
    isServiceStartedRaw,
    isTransfer,
    // Estáveis (refs e setters do React): entram só porque vêm de fora deste hook.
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
  ]);

  // Retomada depois da confirmação: o formulário já enviado não volta (o envio é POST
  // e duplicaria as respostas). Espera o serviço carregar com as respostas gravadas.
  useEffect(() => {
    if (retomadaPosConfirmacao !== serviceId) return;
    if (!formAnsweredOnServer(service)) return;
    setFormState(prev => (prev.formCompleted ? prev : { ...prev, formCompleted: true }));
  }, [retomadaPosConfirmacao, serviceId, service, setFormState]);

  return { hydratedRef, linhaDeBaseRef, hidratacao, saveBackendDraft };
}

