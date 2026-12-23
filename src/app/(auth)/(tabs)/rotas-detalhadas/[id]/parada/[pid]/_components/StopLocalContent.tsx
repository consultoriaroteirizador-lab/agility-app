import type { ReactNode } from 'react';
import { Linking } from 'react-native';

import { Box, LocalIcon, Text, TouchableOpacityBox } from '@/components';
import { formatAddress } from '@/domain/agility/address/dto/response/address.response';
import type { ServiceResponse } from '@/domain/agility/service/dto';
import { ServiceType } from '@/domain/agility/service/dto/types';
import { measure } from '@/theme';

import { TentativasAnteriores } from './shared/TentativasAnteriores';

interface StopLocalContentProps {
  service: ServiceResponse;
  customerName: string;
  serviceTypeLabel: string;
  onOpenSupport: () => void;
  /** Os botões da parada (`StopActions`), já montados pela tela. */
  actions: ReactNode;
}

/** Aba "Local" da vista de parada única da tela genérica (`parada/[pid]/index.tsx`). */
export function StopLocalContent({ service, customerName, serviceTypeLabel, onOpenSupport, actions }: StopLocalContentProps) {
  return (
    <Box gap="y16" pb="y24" alignItems='center'>
      {/* Customer Information */}
      <Box flexDirection="row" justifyContent="space-between" alignItems="center">
        <Box flexDirection="row" alignItems="center" gap="x8">
          <Box width={18} height={18} backgroundColor="gray300" borderRadius="s9" />
          <Text preset="text15" fontWeightPreset='semibold' color="colorTextPrimary">
            {customerName}
          </Text>
          {service.identificationCode && (
            <Text preset="text13" color="gray400">
              #{service.identificationCode}
            </Text>
          )}
        </Box>
        <Box flexDirection="row" gap="x12">
          {/* Chat button */}
          <TouchableOpacityBox
            backgroundColor="primary10"
            padding="y8"
            paddingHorizontal="x12"
            borderRadius="s8"
            borderWidth={1}
            borderColor="primary20"
            onPress={onOpenSupport}
            accessibilityLabel="Falar com o suporte"
          >
            <LocalIcon iconName="chat" size={measure.m20} color="primary100" />
          </TouchableOpacityBox>

          {/* Phone button */}
          {service.clientPhone ? (
            <TouchableOpacityBox
              backgroundColor="tertiary10"
              padding="y8"
              paddingHorizontal="x12"
              borderRadius="s8"
              borderWidth={1}
              borderColor="tertiary100"
              onPress={() => {
                Linking.openURL(`tel:${service.clientPhone}`);
              }}
            >
              <LocalIcon iconName="phone" size={measure.m20} color="tertiary100" />
            </TouchableOpacityBox>
          ) : null}
        </Box>
      </Box>

      {/* Tentativas anteriores: só aparece quando o pedido já falhou antes. */}
      <TentativasAnteriores serviceId={service.id} attemptCount={service.attemptCount ?? 0} />

      {/* Service Information */}
      <Box backgroundColor="gray50" p="y12" borderRadius="s12">
        <Text preset="text14" color="gray600">
          Serviço: {serviceTypeLabel}
        </Text>
      </Box>

      {/* Origem → Destino (TRANSFER ponto-a-ponto) */}
      {service.serviceType === ServiceType.TRANSFER && (service.pickupAddress || service.deliveryAddress) && (
        <Box backgroundColor="secondary10" p="y12" borderRadius="s12" gap="y8">
          <Box flexDirection="row" alignItems="center" gap="x8">
            <LocalIcon iconName="location" size={measure.m20} color="secondary100" />
            <Box flex={1}>
              <Text preset="text12" color="gray600">Origem (coleta)</Text>
              <Text preset="text14" fontWeightPreset="semibold" color="colorTextPrimary">
                {formatAddress(service.pickupAddress) ?? 'Origem não informada'}
              </Text>
            </Box>
          </Box>
          <Text preset="text16" color="secondary100" textAlign="center">↓</Text>
          <Box flexDirection="row" alignItems="center" gap="x8">
            <LocalIcon iconName="location" size={measure.m20} color="primary100" />
            <Box flex={1}>
              <Text preset="text12" color="gray600">Destino (entrega)</Text>
              <Text preset="text14" fontWeightPreset="semibold" color="colorTextPrimary">
                {formatAddress(service.deliveryAddress) ?? 'Destino não informado'}
              </Text>
            </Box>
          </Box>
        </Box>
      )}

      {/* Observation/Notes */}
      {service.problemDescription && (
        <Box>
          <Text preset="text14" fontWeightPreset='bold' color="gray600" mb="y8">
            Observação
          </Text>
          <Box backgroundColor="gray50" p="y12" borderRadius="s12">
            <Text preset="text14" color="colorTextPrimary">
              {service.problemDescription}
            </Text>
          </Box>
        </Box>
      )}

      {/* Action Buttons */}
      {actions}
    </Box>
  );
}
