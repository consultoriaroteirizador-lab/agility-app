import { useCallback, useState } from 'react';

import type * as ImagePicker from 'expo-image-picker';

import type { PickupEvidence, RecipientData } from './paradaContext.types';

interface UseParadaTransferParams {
  recipient: RecipientData;
  photos: ImagePicker.ImagePickerAsset[];
  signature: string | null;
  observation: string;
  /** Zera recebedor, fotos, assinatura, observação e checklist (`useParadaEvidencia`). */
  limparEvidencia: () => void;
  setCheckCompleted: (value: boolean) => void;
  setDelivered: (value: boolean) => void;
  setEtapa: (etapa: number) => void;
}

/**
 * TRANSFER: o wizard de 2 pernas (coleta na origem A → entrega no destino B) e o snapshot da evidência da coleta.
 * `'use no memo'`: ver `useParadaServico`.
 */
export function useParadaTransfer({
  recipient,
  photos,
  signature,
  observation,
  limparEvidencia,
  setCheckCompleted,
  setDelivered,
  setEtapa,
}: UseParadaTransferParams) {
  'use no memo';
  // Perna atual do TRANSFER: 'pickup' (coleta na origem) → 'delivery' (entrega no destino).
  const [transferLeg, setTransferLeg] = useState<'pickup' | 'delivery'>('pickup');
  // Coleta na origem concluída (evidência capturada). Persistido no draft.
  const [pickupDone, setPickupDone] = useState(false);
  // Snapshot da evidência da coleta na origem (perna 1) — guardado ao avançar para a
  // entrega, pois recipient/photos/signature são reaproveitados na perna 2.
  const [pickupEvidence, setPickupEvidence] = useState<PickupEvidence | null>(null);

  // TRANSFER: conclui a perna de COLETA na origem. Faz snapshot da evidência atual
  // (recebedor/assinatura/fotos/obs) em `pickupEvidence`, reseta os campos de evidência
  // para a perna de ENTREGA e avança o wizard para o destino.
  const commitPickupLeg = useCallback(() => {
    const photoUrls = (photos as { uri: string; __s3Url?: string }[])
      .map((p) => p.__s3Url ?? (p.uri.startsWith('http') ? p.uri : undefined))
      .filter((u): u is string => !!u);
    // Sem rede a foto fica no aparelho: guarda a URI para a conclusão enfileirada não a perder.
    const localPhotoUris = (photos as { uri: string; __s3Url?: string; __localUri?: string }[])
      .filter((p) => !p.__s3Url && !p.uri.startsWith('http'))
      .map((p) => p.__localUri ?? p.uri);
    const sigUrl = signature ?? undefined;

    setPickupEvidence({
      receivedBy: recipient.nome || undefined,
      receivedByDocumentType: recipient.numeroDocumento?.trim() ? recipient.tipoDocumento : undefined,
      receivedByDocument: recipient.numeroDocumento?.trim() || undefined,
      receivedByRelationCode: recipient.relationCode,
      receivedByRelationLabel: recipient.relationLabel,
      signatureUrl: sigUrl,
      photoUrls,
      ...(localPhotoUris.length > 0 ? { localPhotoUris } : {}),
      notes: observation || undefined,
    });

    // Reset da evidência para a perna de entrega (destino B).
    limparEvidencia();
    setCheckCompleted(false);
    setDelivered(false);

    setPickupDone(true);
    setTransferLeg('delivery');
    setEtapa(1);
  }, [
    photos,
    signature,
    recipient.nome,
    recipient.tipoDocumento,
    recipient.numeroDocumento,
    recipient.relationCode,
    recipient.relationLabel,
    observation,
    // Estáveis (setters do React e `useCallback` sem dependências): entram só porque vêm de fora deste hook.
    limparEvidencia,
    setCheckCompleted,
    setDelivered,
    setEtapa,
  ]);

  /** A parte do `resetState` do provider que cabe a este hook. */
  const resetTransfer = useCallback(() => {
    setTransferLeg('pickup');
    setPickupDone(false);
    setPickupEvidence(null);
  }, []);

  return {
    transferLeg,
    setTransferLeg,
    pickupDone,
    setPickupDone,
    pickupEvidence,
    setPickupEvidence,
    commitPickupLeg,
    resetTransfer,
  };
}
