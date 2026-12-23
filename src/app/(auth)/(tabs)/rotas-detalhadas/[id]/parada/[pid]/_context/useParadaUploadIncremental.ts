import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';

import type * as ImagePicker from 'expo-image-picker';

import { erroDeRede } from '@/api/apiErrorMessage';
import { uploadBase64Signature, uploadMultipleServicePhotos } from '@/domain/agility/service/serviceUploadUtils';
import { semInternet, vaiParaAFila } from '@/services/offline/runOrQueue';

interface UseParadaUploadIncrementalParams {
  serviceId: string;
  rotaId: string;
  isTerminalStatus: boolean;
  photos: ImagePicker.ImagePickerAsset[];
  setPhotos: Dispatch<SetStateAction<ImagePicker.ImagePickerAsset[]>>;
  signature: string | null;
  setSignatureState: Dispatch<SetStateAction<string | null>>;
}

/**
 * Upload incremental, em segundo plano, das fotos e da assinatura assim que entram na evidência (um crash não perde
 * o que já subiu). Sem rede, ou com ação da rota na fila, a foto fica no aparelho. `'use no memo'`: ver
 * `useParadaServico`.
 */
export function useParadaUploadIncremental({
  serviceId,
  rotaId,
  isTerminalStatus,
  photos,
  setPhotos,
  signature,
  setSignatureState,
}: UseParadaUploadIncrementalParams) {
  'use no memo';
  // URIs locais já em upload — evita disparar duas vezes para a mesma foto.
  const inFlightUploadsRef = useRef<Set<string>>(new Set());
  const inFlightSignatureRef = useRef<string | null>(null);

  // Auto-upload incremental de fotos. Detecta assets adicionados ao array de fotos
  // (via MultiPhotoPicker ou diretamente via setPhotos) que ainda não têm `__s3Url`,
  // marca como 'uploading' e sobe ao S3 em background. Quando termina, troca `uri`
  // pela URL S3 e marca 'uploaded'. Em falha, marca 'failed' para retry manual.
  useEffect(() => {
    if (!serviceId || isTerminalStatus) return;

    type MaybeUploadingAsset = ImagePicker.ImagePickerAsset & {
      __s3Url?: string;
      __uploadStatus?: 'uploading' | 'uploaded' | 'failed' | 'offline';
      __localUri?: string;
    };

    const pending = (photos as MaybeUploadingAsset[]).filter(p => {
      if (p.__s3Url) return false;
      if (p.uri.startsWith('http')) return false;
      if (p.__uploadStatus === 'uploading') return false;
      if (p.__uploadStatus === 'uploaded') return false;
      if (p.__uploadStatus === 'failed') return false; // requires manual retry via retryPhotoUpload
      // Tirada sem rede: fica no aparelho até a finalização (sobe online ou vai na fila); não repete aqui.
      if (p.__uploadStatus === 'offline') return false;
      if (inFlightUploadsRef.current.has(p.uri)) return false;
      return true;
    });

    if (pending.length === 0) return;

    // Mark them as uploading synchronously (single setPhotos call) so we don't re-enter.
    const markedUris = new Set(pending.map(p => p.uri));
    // Sem rede, ou com ação desta rota ainda na fila, nem tenta: a foto fica no aparelho, sem marca de erro, e sobe
    // pela fila junto com a conclusão. Subir agora, com a fila da rota andando em sinal fraco, travava o "Finalizar"
    // em "Aguarde o upload" (teste de 17/12). Nenhuma se perde.
    if (semInternet() || vaiParaAFila(rotaId)) {
      setPhotos(prev =>
        (prev as MaybeUploadingAsset[]).map(p =>
          markedUris.has(p.uri)
            ? ({ ...p, __localUri: p.uri, __uploadStatus: 'offline' } as unknown as ImagePicker.ImagePickerAsset)
            : p,
        ),
      );
      return;
    }
    pending.forEach(p => inFlightUploadsRef.current.add(p.uri));
    setPhotos(prev =>
      (prev as MaybeUploadingAsset[]).map(p =>
        markedUris.has(p.uri)
          ? ({ ...p, __localUri: p.uri, __uploadStatus: 'uploading' } as unknown as ImagePicker.ImagePickerAsset)
          : p,
      ),
    );

    // Fire-and-forget per-asset uploads.
    pending.forEach(async (asset) => {
      try {
        const urls = await uploadMultipleServicePhotos([asset], serviceId, 'before');
        const s3Url = urls[0];
        setPhotos(prev =>
          (prev as MaybeUploadingAsset[]).map(p => {
            const localKey = p.__localUri ?? p.uri;
            if (localKey !== asset.uri) return p;
            // NÃO trocar `uri` pela key do S3: o backend retorna a KEY relativa
            // (ex.: "services/.../photo.jpg"), que o <Image> não consegue carregar
            // (miniatura em branco). Mantemos o `uri` LOCAL para o preview e guardamos
            // a key em `__s3Url` — a submissão e o filtro de pendentes usam `__s3Url`.
            return s3Url
              ? ({ ...p, __s3Url: s3Url, __uploadStatus: 'uploaded', __localUri: localKey } as unknown as ImagePicker.ImagePickerAsset)
              : ({ ...p, __uploadStatus: 'failed', __localUri: localKey } as unknown as ImagePicker.ImagePickerAsset);
          }),
        );
      } catch (err) {
        if (__DEV__) {
          console.warn('[ParadaContext] incremental photo upload failed:', err);
        }
        setPhotos(prev =>
          (prev as MaybeUploadingAsset[]).map(p => {
            const localKey = p.__localUri ?? p.uri;
            if (localKey !== asset.uri) return p;
            // Sem resposta do servidor (a rede caiu): fica no aparelho como as tiradas sem rede.
            return { ...p, __uploadStatus: erroDeRede(err) ? 'offline' : 'failed', __localUri: localKey } as unknown as ImagePicker.ImagePickerAsset;
          }),
        );
      } finally {
        inFlightUploadsRef.current.delete(asset.uri);
      }
    });
  }, [photos, serviceId, rotaId, isTerminalStatus, setPhotos]);

  // Auto-upload incremental da assinatura. Quando recebemos base64 (saveAssinatura
  // do canvas), sobe ao S3 e troca o valor por URL — assim mesmo um crash não perde
  // a assinatura coletada.
  useEffect(() => {
    if (!serviceId || isTerminalStatus) return;
    if (!signature) return;
    if (!signature.startsWith('data:')) return; // já é URL
    if (inFlightSignatureRef.current === signature) return;

    inFlightSignatureRef.current = signature;

    // Timeout defensivo: se a request travar (rede caída sem rejeição), libera
    // o ref para permitir retry em próximos renders.
    const SIGNATURE_UPLOAD_TIMEOUT_MS = 15000;
    let timedOut = false;
    const timeoutPromise = new Promise<null>((resolve) => {
      setTimeout(() => {
        timedOut = true;
        resolve(null);
      }, SIGNATURE_UPLOAD_TIMEOUT_MS);
    });

    Promise.race([uploadBase64Signature(signature, serviceId), timeoutPromise])
      .then(url => {
        if (timedOut) {
          if (__DEV__) {
            console.warn('[ParadaContext] signature upload timed out, will retry on next render');
          }
          return;
        }
        if (url) {
          setSignatureState(url);
        }
      })
      .catch(err => {
        if (__DEV__) {
          console.warn('[ParadaContext] incremental signature upload failed:', err);
        }
      })
      .finally(() => {
        inFlightSignatureRef.current = null;
      });
  }, [signature, serviceId, isTerminalStatus, setSignatureState]); // o setter é estável: entra só porque vem de fora
}
