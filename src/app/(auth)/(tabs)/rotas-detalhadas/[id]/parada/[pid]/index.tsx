import { useCallback, useState } from 'react';

import { useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, usePathname, useRouter } from 'expo-router';

import { ScreenBase, ServiceFlowTheme, Text } from '@/components';
import { ButtonBack } from '@/components/Button/ButtonBack';
import { useFindOneService } from '@/domain/agility/service/useCase';

import { StopActions } from './_components';
import { ParadaAgrupadaView } from './_components/ParadaAgrupadaView';
import { ParadaUnicaView } from './_components/ParadaUnicaView';
import { CarregandoParada, ParadaNaoEncontrada, ParametrosDaRotaAusentes } from './_components/StopDetailFallbacks';
import { useStopActions } from './_hooks';
import { useAbrirNotaDaParada } from './_hooks/useAbrirNotaDaParada';
import { useAcoesDaParadaUnica } from './_hooks/useAcoesDaParadaUnica';
import { useChegadaDaParada } from './_hooks/useChegadaDaParada';
import { useConcluirRotaPelaParada } from './_hooks/useConcluirRotaPelaParada';
import { useRedirecionarPorTipo } from './_hooks/useRedirecionarPorTipo';
import { useStopDetailData } from './_hooks/useStopDetailData';
import { TabType } from './_types/stop.types';
import { exibicaoDaParada, serviceTypeLabelDe } from './_utils/stopDisplay';

/**
 * Stop Detail Screen
 * Displays detailed information about a stop/service
 *
 * Parada de 1 pedido com tipo conhecido redireciona para o fluxo do tipo
 * (`useRedirecionarPorTipo`); parada agrupada é o índice das notas
 * (`ParadaAgrupadaView`). A vista de parada única (`ParadaUnicaView`) só aparece
 * enquanto a lista da rota carrega ou para tipo desconhecido. A ordem das
 * chamadas de hook abaixo é a de antes da quebra da tela em arquivos.
 */
function StopDetailContent() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useLocalSearchParams<{ id: string; pid: string }>();
  const routeId = params.id as string;
  const serviceId = params.pid as string;

  const {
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
  } = useStopDetailData(routeId, serviceId);

  // Stop actions
  const {
    handleGoToLocation,
    handleStartAttendance,
    handleMarkAsFailed,
    isStarting,
    isStartingAttendance,
  } = useStopActions({
    serviceId,
    routeId,
    serviceStatus: service?.status,
    isServiceInProgress: service?.isInProgress,
    serviceStartDate: service?.startDate ? String(service.startDate) : null,
  });

  // Query client hoisted aqui porque a chegada da parada e a abertura de nota,
  // logo a seguir, precisam dele.
  const queryClient = useQueryClient();

  const chegada = useChegadaDaParada({ pedidosDaParada, service, serviceId, routeId, stopStatus });

  const handleOpenNota = useAbrirNotaDaParada({
    pedidosDaParada,
    temEtapaPropriaAntesDoAtendimento: chegada.temEtapaPropriaAntesDoAtendimento,
    serviceType: service?.serviceType,
    routeId,
    router,
    queryClient,
    showToast: chegada.showToast,
  });

  // Local state
  const [activeTab, setActiveTab] = useState<TabType>('local');
  const [showCompleteModal, setShowCompleteModal] = useState(false);
  const [showFailureModal, setShowFailureModal] = useState(false);
  const [navModalVisible, setNavModalVisible] = useState(false);
  const [showConcluirRotaModal, setShowConcluirRotaModal] = useState(false);

  // `hasArrivedAtLocation` = está EM ATENDIMENTO (chegou no cliente). Derivado do
  // backend (IN_ATTENDANCE) — não há estado local. "Estou aqui" → start-attendance.
  // IN_PROGRESS é apenas "a caminho" e NÃO conta como chegada.
  const hasArrivedAtLocation = !!(
    service?.isInAttendance ||
    service?.status === 'IN_ATTENDANCE'
  );

  // Concluir a rota: online ou, sem rede, pela fila (Task 11). Sai para a lista sem esperar o refetch.
  const fecharConcluirRotaModal = useCallback(() => setShowConcluirRotaModal(false), []);
  const { concluirRota, isConcluindo: isCompletingRouting } = useConcluirRotaPelaParada(routeId, fecharConcluirRotaModal);

  useRedirecionarPorTipo({ service, isLoading, router, routeId, serviceId, isLoadingServices, isParadaAgrupada });

  const {
    handleArrivedAtLocation,
    handleServiceCompleted,
    handleServiceNotCompleted,
    handleCompleteRouting,
    confirmCompleteRouting,
  } = useAcoesDaParadaUnica({ service, router, routeId, serviceId, handleStartAttendance, setShowConcluirRotaModal, concluirRota });

  // Early returns AFTER all hooks
  if (!routeId || !serviceId) {
    return <ParametrosDaRotaAusentes routeId={routeId} serviceId={serviceId} onBack={() => router.back()} />;
  }

  if (isLoading) {
    return <CarregandoParada />;
  }

  // Erro com a parada guardada no aparelho (a busca caiu por rede): mostra a guardada. Só sem nenhuma é "não encontrada".
  if (!service) {
    return <ParadaNaoEncontrada onBack={() => router.back()} />;
  }

  // Map data from backend
  const serviceTypeLabel = serviceTypeLabelDe(service);
  const exibicao = exibicaoDaParada(service, address, serviceTypeLabel);

  // O `ScreenBase` é um só para as duas vistas: trocar de vista (a lista da rota chega e
  // a parada se revela agrupada) mantém o mesmo `ScreenBase`, como quando tudo morava aqui.
  return (
    <ScreenBase
      scrollable
      buttonLeft={<ButtonBack />}
      title={
        <Text preset="text16" fontWeightPreset="semibold" color="colorTextPrimary" textAlign="center" numberOfLines={2}>
          {exibicao.addressText}
        </Text>
      }
    >
      {isParadaAgrupada ? (
        <ParadaAgrupadaView
          customerName={exibicao.customerName}
          mostraBlocoDeChegada={chegada.mostraBlocoDeChegada}
          representanteDaParada={chegada.representanteDaParada}
          address={address}
          routeId={routeId}
          isEnRoute={chegada.isEnRouteParada}
          isStarting={chegada.isStartingParada}
          isStartingAttendance={chegada.isStartingAttendanceParada}
          isStartBlocked={chegada.isStartBlockedParada}
          startBlockReason={stopStatus.startBlockReason}
          onGoToLocation={chegada.handleGoToLocationParada}
          onArrived={chegada.handleArrivedParada}
          pedidosDaParada={pedidosDaParada}
          notas={notas}
          onOpenNota={handleOpenNota}
          compartimentoDe={compartimentoDe}
        />
      ) : (
        <ParadaUnicaView
          service={service}
          exibicao={exibicao}
          serviceTypeLabel={serviceTypeLabel}
          compartimentoDe={compartimentoDe}
          userLocation={userLocation}
          isLoadingAddress={isLoadingAddress}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          navModalVisible={navModalVisible}
          setNavModalVisible={setNavModalVisible}
          showConcluirRotaModal={showConcluirRotaModal}
          setShowConcluirRotaModal={setShowConcluirRotaModal}
          textoConcluir={textoConcluir}
          isCompletingRouting={isCompletingRouting}
          onConfirmConcluirRota={confirmCompleteRouting}
          onOpenSupport={() => {
            // Mesmo destino das etapas de confirmação: o suporte real, voltando para esta parada.
            router.push({
              pathname: '/(auth)/(tabs)/menu/suporte',
              params: { returnTo: pathname },
            });
          }}
          actions={
            <StopActions
              {...stopStatus}
              hasArrivedAtLocation={hasArrivedAtLocation}
              isStarting={isStarting}
              isStartingAttendance={isStartingAttendance}
              isCompletingRouting={isCompletingRouting}
              onGoToLocation={handleGoToLocation}
              onArrivedAtLocation={handleArrivedAtLocation}
              onServiceCompleted={handleServiceCompleted}
              onServiceNotCompleted={handleServiceNotCompleted}
              onCompleteRouting={handleCompleteRouting}
            />
          }
        />
      )}
    </ScreenBase>
  );
}

/**
 * Nota de SERVIÇO usa o laranja nas ações — ver `ServiceFlowTheme`.
 *
 * O tema tem que envolver a tela inteira, e o `serviceType` só existe depois
 * do fetch; por isso o wrapper fica aqui fora, com o conteúdo num componente
 * separado. O `useFindOneService` é o MESMO do conteúdo (mesma chave de
 * react-query), então não gera requisição a mais.
 */
export default function StopDetailScreen() {
  const { pid } = useLocalSearchParams<{ id: string; pid: string }>();
  const { service } = useFindOneService((pid as string) || '');

  return (
    <ServiceFlowTheme serviceType={service?.serviceType}>
      <StopDetailContent />
    </ServiceFlowTheme>
  );
}
