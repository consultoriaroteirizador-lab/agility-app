import { useEffect, useRef, type MutableRefObject } from 'react';

import type * as ImagePicker from 'expo-image-picker';

import type { ServiceDraftData } from '@/domain/agility/service/dto';
import type { PaymentMethodType } from '@/domain/agility/service/dto/types';
import type { useSaveServiceDraft } from '@/domain/agility/service/useCase';
import { saveParadaDraft, type ParadaDraft } from '@/services/storage/paradaDraftStorage';
import { parseBRLToCents } from '@/utils/parseCurrency';

import { deliveredFromDraftEtapa } from '../_utils/draftResume';
import { draftHasAnyValue, pickupEvidenceToDraft, recipientToDraft } from '../_utils/paradaDraftMapping';

import type { ChecklistState, FormState, PickupEvidence, RecipientData } from './paradaContext.types';

interface UseParadaRascunhoAutoSaveParams {
  serviceId: string;
  /** Devolvida por `useParadaRascunho`: o auto-save só começa depois da hidratação do serviceId atual. */
  hydratedRef: MutableRefObject<string | null>;
  /**
   * Devolvida por `useParadaRascunho`: serviceId cujo rascunho restaurado já é o do servidor. A primeira passada
   * depois da hidratação só registra o conteúdo, sem gravar (reabrir a parada não regrava o mesmo rascunho).
   */
  linhaDeBaseRef: MutableRefObject<string | null>;
  /** Contador de hidratações de `useParadaRascunho`: garante uma passada do auto-save logo depois de cada uma. */
  hidratacao: number;
  saveBackendDraft: ReturnType<typeof useSaveServiceDraft>['saveDraft'];
  isTerminalStatus: boolean;
  finalizing: boolean;
  /** Conclusão deu certo: o rascunho deste serviceId não é mais gravado (a tela pode sair antes do `resetState`). */
  showSuccess: boolean;
  recipient: RecipientData;
  observation: string;
  photos: ImagePicker.ImagePickerAsset[];
  signature: string | null;
  paymentAmount: string;
  paymentMethod: PaymentMethodType | null;
  etapa: number;
  checklist: ChecklistState;
  formAnswersMap: FormState['formAnswersMap'];
  isTransfer: boolean;
  transferLeg: 'pickup' | 'delivery';
  pickupDone: boolean;
  pickupEvidence: PickupEvidence | null;
}

/**
 * Auto-save do rascunho: local na hora, backend com debounce. Separado de `useParadaRascunho` porque, entre a
 * hidratação e este efeito, rodam os de upload incremental (ordem dos efeitos do provider). `'use no memo'`: ver
 * `useParadaServico`.
 */
export function useParadaRascunhoAutoSave({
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
  formAnswersMap,
  isTransfer,
  transferLeg,
  pickupDone,
  pickupEvidence,
}: UseParadaRascunhoAutoSaveParams) {
  'use no memo';
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const SAVE_DEBOUNCE_MS = 800;
  // Último conteúdo que o servidor tem (enviado ou restaurado dele). Conteúdo igual não é gravado de novo: o efeito
  // também roda quando só a identidade de um objeto muda.
  const ultimoNoServidorRef = useRef<{ serviceId: string; chave: string } | null>(null);
  // serviceId concluído com sucesso cujo status terminal ainda não chegou. Liga quando `showSuccess` sobe e solta
  // quando o status vira terminal (dali em diante ele mesmo bloqueia, e "Reabrir parada" volta a gravar).
  const concluidoRef = useRef<string | null>(null);
  const sucessoAnteriorRef = useRef(false);

  // Auto-save com debounce. Só roda depois da hidratação estar completa para o
  // serviceId atual. Persiste local imediatamente; backend com debounce de 800ms.
  // `finalizing` corta TUDO — durante o handleFinalizar o status do service vai virar
  // COMPLETED e qualquer save em andamento causaria erro/no-op. Cleanup limpa o timer.
  useEffect(() => {
    if (!serviceId) return;
    if (showSuccess && !sucessoAnteriorRef.current) concluidoRef.current = serviceId;
    sucessoAnteriorRef.current = showSuccess;
    if (isTerminalStatus) {
      if (concluidoRef.current === serviceId) concluidoRef.current = null;
      return;
    }
    if (concluidoRef.current === serviceId) return;
    if (hydratedRef.current !== serviceId) return;
    if (finalizing) return;

    const photoUrls = (photos as { uri: string; __s3Url?: string }[])
      .map(p => p.__s3Url ?? (p.uri.startsWith('http') ? p.uri : undefined))
      .filter((u): u is string => !!u);

    const sigUrl = signature && signature.startsWith('http') ? signature : undefined;
    const cents = paymentAmount ? parseBRLToCents(paymentAmount) : null;

    // Deriva de `recipientToDraft` em vez de repetir campo a campo (`!!recipient.nome`
    // sozinho já perdeu `relationCode`/`relationLabel` uma vez): quando `recipientType`
    // é a ÚNICA coisa que a empresa pede (ex.: "Ninguém acompanhou", tudo o mais HIDDEN),
    // o motorista só preenche a relação — sem isto, `hasContent` fica falso e o draft
    // nunca é gravado, perdendo a única evidência que existe se o app morrer aqui.
    const recipientDraft = recipientToDraft(recipient);
    const hasRecipientContent = draftHasAnyValue(recipientDraft);

    const hasContent =
      hasRecipientContent ||
      !!observation ||
      photoUrls.length > 0 ||
      !!sigUrl ||
      (cents !== null && cents > 0) ||
      !!paymentMethod ||
      Object.keys(formAnswersMap).length > 0 ||
      // Etapa ≥ 3 = o motorista já confirmou ("Entreguei"/"Coletei"/"Concluí"). A retomada no check depois de
      // recarregar o app (`deliveredFromDraftEtapa`, em `useParadaRascunho`) depende deste rascunho, que pode
      // não ter mais nada preenchido ainda.
      deliveredFromDraftEtapa(etapa) ||
      // TRANSFER: a perna/coleta concluída é conteúdo relevante (mesmo sem recebedor),
      // para retomar a perna de entrega após crash.
      (isTransfer && (pickupDone || transferLeg === 'delivery'));

    const draft: ServiceDraftData = {
      recipient: recipientDraft,
      observation: observation || undefined,
      photoUrls: photoUrls.length > 0 ? photoUrls : undefined,
      signatureUrl: sigUrl,
      paymentAmountCents: cents !== null && cents > 0 ? cents : undefined,
      paymentMethod: paymentMethod ?? undefined,
      etapa,
      checklist,
      formAnswers:
        Object.keys(formAnswersMap).length > 0 ? formAnswersMap : undefined,
      // TRANSFER: estado do wizard de 2 pernas + snapshot da evidência da origem.
      ...(isTransfer
        ? {
            transferLeg,
            pickupDone,
            pickupEvidence: pickupEvidence ? pickupEvidenceToDraft(pickupEvidence) : undefined,
          }
        : {}),
    };

    const chave = JSON.stringify(draft);
    if (linhaDeBaseRef.current === serviceId) {
      linhaDeBaseRef.current = null;
      ultimoNoServidorRef.current = { serviceId, chave };
      return;
    }
    if (!hasContent) return;
    const ultimo = ultimoNoServidorRef.current;
    if (ultimo?.serviceId === serviceId && ultimo.chave === chave) return;

    // Local: gravação síncrona-rápida (cache para hidratar sem flicker / offline).
    const localDraft: ParadaDraft = { ...draft, localUpdatedAt: Date.now() };
    void saveParadaDraft(serviceId, localDraft);

    // Backend: debounced fire-and-forget. Falhas só são logadas (vide useSaveServiceDraft).
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      ultimoNoServidorRef.current = { serviceId, chave };
      saveBackendDraft({
        id: serviceId,
        draft: { ...draft, clientDraftUpdatedAt: new Date().toISOString() },
      });
    }, SAVE_DEBOUNCE_MS);

    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [
    serviceId,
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
    formAnswersMap,
    saveBackendDraft,
    isTransfer,
    transferLeg,
    pickupDone,
    pickupEvidence,
    hidratacao,
    // Estáveis (refs): entram só porque vêm de fora deste hook.
    hydratedRef,
    linhaDeBaseRef,
  ]);
}
