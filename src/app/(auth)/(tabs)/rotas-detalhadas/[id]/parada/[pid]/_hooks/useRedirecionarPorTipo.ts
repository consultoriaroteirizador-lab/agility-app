import { useEffect } from 'react';

import type { useRouter } from 'expo-router';

import type { ServiceResponse } from '@/domain/agility/service/dto';
import { ServiceType } from '@/domain/agility/service/dto/types';

interface UseRedirecionarPorTipoParams {
  service: ServiceResponse | null | undefined;
  isLoading: boolean;
  router: ReturnType<typeof useRouter>;
  routeId: string;
  serviceId: string;
  isLoadingServices: boolean;
  isParadaAgrupada: boolean;
}

/**
 * A tela genérica da parada (`parada/[pid]/index.tsx`) troca a si mesma pelo fluxo do tipo
 * do pedido quando a parada tem 1 pedido. Parada agrupada fica: ela é o índice das notas.
 */
export function useRedirecionarPorTipo({
  service,
  isLoading,
  router,
  routeId,
  serviceId,
  isLoadingServices,
  isParadaAgrupada,
}: UseRedirecionarPorTipoParams) {
  // Auto-redirect for DELIVERY and PICKUP service types
  useEffect(() => {
    if (isLoading || !service) return;
    // Parada agrupada: esta tela é o ÍNDICE das notas. Só redireciona quando a
    // parada tem 1 pedido (comportamento idêntico ao de hoje). O guard de
    // isLoadingServices evita redirecionar antes de saber quantas notas são.
    if (isLoadingServices || isParadaAgrupada) return;

    console.log('[StopDetailScreen] Service type:', service.serviceType);
    console.log('[StopDetailScreen] ServiceType enum:', ServiceType);

    const isDelivery = service.serviceType === ServiceType.DELIVERY;
    const isPickup = service.serviceType === ServiceType.PICKUP;

    if (isDelivery) {
      router.replace({
        pathname: '/rotas-detalhadas/[id]/parada/[pid]/entrega',
        params: { id: routeId, pid: serviceId },
      });
      return;
    }

    if (isPickup) {
      router.replace({
        pathname: '/rotas-detalhadas/[id]/parada/[pid]/coleta',
        params: { id: routeId, pid: serviceId },
      });
      return;
    }

    // Service types (INSTALLATION, MAINTENANCE, EXCHANGE)
    if (service.serviceType === ServiceType.SERVICE) {
      console.log('[StopDetailScreen] Redirecting to service');
      router.replace({
        pathname: '/rotas-detalhadas/[id]/parada/[pid]/service',
        params: { id: routeId, pid: serviceId },
      });
      return;
    }

    // TRANSFER (origem A → destino B): wizard de 2 pernas.
    // (pathname cast: rota nova entra no typegen do expo-router quando o Metro roda.)
    if (service.serviceType === ServiceType.TRANSFER) {
      router.replace({
        pathname: '/rotas-detalhadas/[id]/parada/[pid]/transfer' as never,
        params: { id: routeId, pid: serviceId },
      });
      return;
    }

    // RETURN: parada final no CD/origem — check-in + conferência das devoluções.
    if (service.serviceType === ServiceType.RETURN) {
      router.replace({
        pathname: '/rotas-detalhadas/[id]/parada/[pid]/retorno' as never,
        params: { id: routeId, pid: serviceId },
      });
      return;
    }
  }, [service, isLoading, router, routeId, serviceId, isLoadingServices, isParadaAgrupada]);
}
