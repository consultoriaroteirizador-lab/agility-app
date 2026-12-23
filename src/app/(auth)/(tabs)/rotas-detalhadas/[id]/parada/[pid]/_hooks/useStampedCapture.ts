import type React from 'react';
import { useCallback, useMemo } from 'react';

import type { ImagePickerAsset } from 'expo-image-picker';

import { useProofStamper } from '@/components/ProofStamp/useProofStamper';
import { resolveCompanyRules } from '@/domain/agility/company/companyRules';
import { requirementsForServiceType, type ServiceFlowType } from '@/domain/agility/company/completionRequirements';
import { useGetMe } from '@/domain/agility/driver/useCase';
import type { ServiceResponse } from '@/domain/agility/service/dto';
import { ServiceType } from '@/domain/agility/service/dto/types';
import { buildStampLines } from '@/domain/agility/service/proofStamp';


import { getStampCoords } from './getStampCoords';

/**
 * Fluxo cujo `photos.stamp` vale para a nota. TRANSFER segue a perna em curso
 * (coleta na origem → entrega no destino); sem perna conhecida, a de coleta —
 * o mesmo default do `ParadaContext`.
 */
export function stampFlowFor(
  serviceType: ServiceType | null | undefined,
  transferLeg: 'pickup' | 'delivery' | null | undefined,
): ServiceFlowType {
  switch (serviceType) {
    case ServiceType.DELIVERY:
      return 'entrega';
    case ServiceType.PICKUP:
      return 'coleta';
    case ServiceType.TRANSFER:
      return transferLeg === 'delivery' ? 'entrega' : 'coleta';
    default:
      return 'servico';
  }
}

/**
 * Carimbo da foto do comprovante para um fluxo. Lê as regras e o nome do
 * motorista do `GET /drivers/me` (a mesma fonte do `ParadaContext`), para servir
 * também à tela de insucesso, que não tem `ParadaProvider`.
 *
 * `processCapture` é `undefined` com o carimbo desligado. Ligado, ele lê a hora e
 * a posição NO MOMENTO EM QUE É CHAMADO — logo depois da câmera, não no envio.
 * `canvas` precisa estar montado na tela.
 */
export function useStampedCapture(
  flow: ServiceFlowType,
  pedidosDaParada: Pick<ServiceResponse, 'notaFiscal'>[],
  /** Pedido (o atual; numa parada agrupada, o que a tela já usa) — identifica a foto no log de falha. */
  serviceId: string | null,
): {
  enabled: boolean;
  processCapture?: (asset: ImagePickerAsset) => Promise<ImagePickerAsset>;
  canvas: React.ReactElement | null;
} {
  const { me } = useGetMe();
  const { stampAsset, canvas } = useProofStamper();

  const enabled = useMemo(
    () => requirementsForServiceType(resolveCompanyRules(me?.companyFeatures).completionRequirements, flow).photos.stamp,
    [me?.companyFeatures, flow],
  );

  const driverName = [me?.firstName, me?.lastName].filter(Boolean).join(' ') || null;

  const processCapture = useCallback(
    async (asset: ImagePickerAsset): Promise<ImagePickerAsset> => {
      try {
        const capturedAt = new Date();
        const coords = await getStampCoords();
        const lines = buildStampLines({
          capturedAt,
          coords,
          driverName,
          notasFiscais: pedidosDaParada.map((p) => p.notaFiscal ?? null),
        });
        return await stampAsset(asset, lines, { serviceId });
      } catch (err) {
        // Nunca trava a entrega: sem carimbo, a foto segue.
        console.error('[carimbo] falha ao desenhar', { serviceId }, err);
        return asset;
      }
    },
    [driverName, pedidosDaParada, serviceId, stampAsset],
  );

  return { enabled, processCapture: enabled ? processCapture : undefined, canvas };
}
