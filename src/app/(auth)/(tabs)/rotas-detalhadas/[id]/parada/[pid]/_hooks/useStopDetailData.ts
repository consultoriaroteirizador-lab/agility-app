import { useMemo } from 'react';

import { useFindOneAddress } from '@/domain/agility/address/useCase';
import { resolveCompanyRules } from '@/domain/agility/company/companyRules';
import { useGetMe } from '@/domain/agility/driver/useCase';
import { mapGrupoToParada } from '@/domain/agility/routing/paradaStatus';
import { resolvePedidosDaParada } from '@/domain/agility/routing/routeCalculations';
import { usePendingReturns } from '@/domain/agility/routing/useCase';
import { ServiceType } from '@/domain/agility/service/dto/types';
import { useFindOneService, useFindServicesByRoutingId } from '@/domain/agility/service/useCase';

import { useCompartimentoDe } from '../../../_hooks';
import { buildDevolucaoList, textoConcluirRota } from '../../../_utils';

import { useStopStatus } from './useStopStatus';
import { useUserLocation } from './useUserLocation';

/**
 * Dados da tela genérica da parada (`parada/[pid]/index.tsx`): o pedido, a lista da rota,
 * os pedidos DESTA parada, o endereço efetivo, a posição do motorista e o status da parada.
 * A ordem das chamadas é a mesma de quando tudo morava na tela.
 */
export function useStopDetailData(routeId: string, serviceId: string) {
  // Plano de carga da rota (fase 5C): onde cada linha do pedido vai no veículo (mesma query do `RotaProvider`, cache).
  const compartimentoDe = useCompartimentoDe(routeId);

  // Fetch service data
  const { service, isLoading, refetch } = useFindOneService(serviceId || '');
  const { services: allServices, isLoading: isLoadingServices } = useFindServicesByRoutingId(routeId || '');
  // A confirmação de concluir a rota lista o que ainda volta com a motorista (rodada 09/10/2026).
  const { pendentes } = usePendingReturns(routeId || '');
  const textoConcluir = useMemo(() => {
    const aDevolver = buildDevolucaoList(pendentes, allServices.map((s) => s.id));
    const temRetorno = allServices.some((s) => s.serviceType === ServiceType.RETURN);
    return textoConcluirRota(aDevolver.map((r) => r.titulo), temRetorno);
  }, [pendentes, allServices]);

  // Get address from service list as fallback
  const serviceFromList = allServices.find((s) => s.id === serviceId);
  const addressFromList = serviceFromList?.address ?? null;

  // Pedidos DESTA parada (mesma porta, contíguos). Mesma função (`resolvePedidosDaParada`,
  // que por sua vez usa `getParadasOrdenadas`) que o gate de "uma por vez" (useStopStatus)
  // usa — as duas precisam concordar sobre o que é "uma parada".
  const pedidosDaParada = useMemo(
    () => resolvePedidosDaParada(allServices, serviceId),
    [allServices, serviceId],
  );

  const isParadaAgrupada = pedidosDaParada.length > 1;

  // Cada nota é uma "parada de 1 pedido" para o card — inclusive o status dela.
  const notas = useMemo(
    () => pedidosDaParada.map((p, i) => mapGrupoToParada([p], i, null)),
    [pedidosDaParada],
  );

  // Embedded address from service (when backend sends it)
  const embeddedAddress = service?.address ?? addressFromList ?? null;
  const shouldFetchAddress = !embeddedAddress && !!service?.addressId;

  // Fetch complete address only if not embedded
  const {
    address: fetchedAddress,
    isLoading: isLoadingAddress,
  } = useFindOneAddress(shouldFetchAddress ? service?.addressId || null : null);

  // Effective address used in the screen
  const address = embeddedAddress ?? fetchedAddress ?? null;

  // User location
  const { userLocation } = useUserLocation();

  // Regras configuráveis da empresa (uma parada por vez / ordem obrigatória) —
  // mesmas flags que o fluxo de entrega/coleta (ParadaContext) usa, pra o gating
  // ser consistente também nesta tela genérica.
  // `useGetMe` (GET /drivers/me) resolve o motorista logado seja ele funcionário
  // ou terceirizado — o antigo useGetProfile (/collaborators/profile) 404ava para
  // terceirizado e apagava a regra operacional para ele.
  const { me } = useGetMe();
  // Opt-out: mesma semântica do backend. Perfil ainda não carregado (rede ruim,
  // primeiro render) NÃO pode desligar a regra — na dúvida, ela vale.
  const rules = resolveCompanyRules(me?.companyFeatures);

  // Calculate stop status
  const stopStatus = useStopStatus({
    service,
    allServices,
    currentServiceId: serviceId,
    enforceSingleActiveStop: rules.enforceSingleActiveStop,
    enforceStopOrder: rules.enforceStopOrder,
  });

  return {
    compartimentoDe,
    service,
    isLoading,
    refetch,
    isLoadingServices,
    textoConcluir,
    pedidosDaParada,
    isParadaAgrupada,
    notas,
    address,
    isLoadingAddress,
    userLocation,
    stopStatus,
  };
}
