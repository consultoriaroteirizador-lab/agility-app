import type { ReactNode } from 'react';

import type * as Location from 'expo-location';

import { Box, NavigationPopup, Text } from '@/components';
import Modal from '@/components/Modal/Modal';
import type { ServiceResponse } from '@/domain/agility/service/dto';
import { linesTitle, serviceLines } from '@/domain/agility/service/serviceLines';

import type { TabType } from '../_types/stop.types';
import type { exibicaoDaParada } from '../_utils/stopDisplay';

import { ServiceLinesList } from './ServiceLinesList';
import { Map } from './shared/Map';
import { StopLocalContent } from './StopLocalContent';
import { StopTabs } from './StopTabs';

interface ParadaUnicaViewProps {
  service: ServiceResponse;
  exibicao: ReturnType<typeof exibicaoDaParada>;
  serviceTypeLabel: string;
  compartimentoDe: (lineId: string) => string | null;
  userLocation: Location.LocationObject | null;
  isLoadingAddress: boolean;
  activeTab: TabType;
  onTabChange: (tab: TabType) => void;
  navModalVisible: boolean;
  setNavModalVisible: (visible: boolean) => void;
  showConcluirRotaModal: boolean;
  setShowConcluirRotaModal: (visible: boolean) => void;
  textoConcluir: string;
  isCompletingRouting: boolean;
  onConfirmConcluirRota: () => void;
  onOpenSupport: () => void;
  /** Os botões da parada (`StopActions`), já montados pela tela. */
  actions: ReactNode;
}

/**
 * Vista de parada de 1 pedido da tela genérica da parada (`parada/[pid]/index.tsx`).
 * O `ScreenBase` fica na tela, compartilhado com o índice da parada agrupada.
 */
export function ParadaUnicaView(props: ParadaUnicaViewProps) {
  const { service, exibicao, serviceTypeLabel, compartimentoDe } = props;
  const { customerName, addressText, horarioLabel, latitude, longitude, navigationDestination } = exibicao;

  // Local tab content
  const localContent = (
    <StopLocalContent
      service={service}
      customerName={customerName}
      serviceTypeLabel={serviceTypeLabel}
      onOpenSupport={props.onOpenSupport}
      actions={props.actions}
    />
  );

  // Aba das linhas: "Itens" no pedido, "Equipamentos" no SERVICE (fase 3C)
  const equipmentContent = (
    <Box gap="y16" pb="y24">
      <ServiceLinesList lines={serviceLines(service)} serviceType={service?.serviceType} compartimentoDe={compartimentoDe} />
    </Box>
  );

  return (
    <>
      <Box flex={1} backgroundColor="white" pt="y8">
        {/* Time and type tags */}
        <Box flexDirection="row" justifyContent="center" gap="x12" mb="y12" px="x16">
          <Box backgroundColor="primary10" px="x12" py="y4" borderRadius="s20">
            <Text preset="text13" color="primary100">
              {serviceTypeLabel}{horarioLabel ? ` ${horarioLabel}` : ''}
            </Text>
          </Box>
        </Box>

        {/* Map */}
        <Map
          latitude={latitude ?? null}
          longitude={longitude ?? null}
          addressText={addressText}
          customerName={customerName}
          userLocation={props.userLocation}
          onNavigatePress={() => props.setNavModalVisible(true)}
          isLoadingAddress={props.isLoadingAddress}
        />

        <Box px="x16">
          <StopTabs
            activeTab={props.activeTab}
            onTabChange={props.onTabChange}
            localContent={localContent}
            equipmentContent={equipmentContent}
            linesTabLabel={linesTitle(service?.serviceType)}
          />
        </Box>
      </Box>

      {/* Navigation Modal */}
      <NavigationPopup
        visible={props.navModalVisible}
        onClose={() => props.setNavModalVisible(false)}
        destination={navigationDestination}
      />

      {/* Concluir Rota Modal */}
      <Modal
        isVisible={props.showConcluirRotaModal}
        preset="action"
        title="Concluir rota"
        text={props.textoConcluir}
        buttonActionTitle={props.isCompletingRouting ? 'Concluindo...' : 'Concluir'}
        buttonCloseTitle="Cancelar"
        onPress={props.onConfirmConcluirRota}
        onClose={() => props.setShowConcluirRotaModal(false)}
      />
    </>
  );
}
