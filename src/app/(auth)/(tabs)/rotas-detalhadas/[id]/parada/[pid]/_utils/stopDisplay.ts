import type { AddressResponse } from '@/domain/agility/address/dto';
import { formatAddress } from '@/domain/agility/address/dto/response/address.response';
import type { ServiceResponse } from '@/domain/agility/service/dto';
import { ServiceType } from '@/domain/agility/service/dto/types';
import { formatHHmm } from '@/functions';

import { isValidCoordinate } from './mapUtils';

/** Rótulo do tipo da parada na tela genérica; tipo desconhecido aparece como veio. */
export function serviceTypeLabelDe(service: Pick<ServiceResponse, 'serviceType'> | null | undefined): string {
  if (!service) return 'Serviço';
  const typeMap: Record<ServiceType, string> = {
    [ServiceType.DELIVERY]: 'Entrega',
    [ServiceType.PICKUP]: 'Coleta',
    [ServiceType.SERVICE]: 'Serviço',
    [ServiceType.TRANSFER]: 'Transferência',
    [ServiceType.RETURN]: 'Retorno',
  };
  return typeMap[service.serviceType as ServiceType] ?? service.serviceType ?? 'Serviço';
}

/**
 * Texto do endereço, ou null quando não há endereço (nem campo preenchido). O `formatAddress` nunca devolve
 * null: sem endereço ele devolve "Endereço não informado", e o `??` do chamador nunca chegava ao fallback.
 */
export function enderecoOuNull(address: AddressResponse | null | undefined): string | null {
  if (!address) return null;
  return formatAddress(address) || null;
}

/** O que a tela genérica da parada mostra do pedido: cliente, endereço, janela e destino do GPS. */
export function exibicaoDaParada(
  service: ServiceResponse,
  address: Pick<AddressResponse, 'formattedAddress' | 'latitude' | 'longitude'> | null,
  serviceTypeLabel: string,
) {
  const customerName = service.fantasyName ?? service.responsible ?? 'Cliente';
  const addressText = enderecoOuNull(service?.address)
    ?? address?.formattedAddress
    ?? (service.addressId ? `Endereço ID: ${service.addressId}` : 'Endereço não disponível');
  // Fallback vazio (não '--:--') p/ não exibir horário quando não há ETA.
  const startTime = formatHHmm(service.estimatedArrival, '');
  const endTime = formatHHmm(service.estimatedCompletion, '');
  const horarioLabel = startTime && endTime ? `${startTime} - ${endTime}` : (startTime || endTime || '');

  // Coordinates
  const latitude = service.address?.latitude ?? address?.latitude;
  const longitude = service.address?.longitude ?? address?.longitude;
  const hasValidCoords = isValidCoordinate(latitude, longitude);

  // Destination for navigation popup
  const navigationDestination = hasValidCoords && latitude && longitude ? {
    latitude,
    longitude,
    name: customerName,
    address: addressText,
    type: serviceTypeLabel,
  } : null;

  return { customerName, addressText, horarioLabel, latitude, longitude, navigationDestination };
}
