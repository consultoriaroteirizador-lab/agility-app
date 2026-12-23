import { Box, Text } from '@/components';
import type { AddressResponse } from '@/domain/agility/address/dto';
import type { Parada } from '@/domain/agility/routing/parada.types';
import type { ServiceResponse } from '@/domain/agility/service/dto';
import { formatHHmm } from '@/functions';

import { TransferOrderList } from '../../../_components/TransferOrderList';
import { formatNotasLabel, formatResumoDaNota, resolveNotaFiscalLabel } from '../../../_utils';

import { StopArrivalView } from './shared/StopArrivalView';

interface ParadaAgrupadaViewProps {
  customerName: string;
  mostraBlocoDeChegada: boolean;
  representanteDaParada: ServiceResponse | null | undefined;
  address: AddressResponse | null;
  routeId: string;
  isEnRoute: boolean;
  isStarting: boolean;
  isStartingAttendance: boolean;
  isStartBlocked: boolean;
  startBlockReason: string | null;
  onGoToLocation: () => void;
  onArrived: () => void;
  pedidosDaParada: ServiceResponse[];
  notas: Parada[];
  onOpenNota: (pid: string) => void;
  compartimentoDe: (lineId: string) => string | null;
}

/**
 * Índice das notas da parada agrupada, na tela genérica da parada (`parada/[pid]/index.tsx`).
 * O `ScreenBase` fica na tela, compartilhado com a vista de parada única.
 */
export function ParadaAgrupadaView(props: ParadaAgrupadaViewProps) {
  const { customerName, mostraBlocoDeChegada, pedidosDaParada, notas, compartimentoDe } = props;
  return (
    <Box flex={1} backgroundColor="white" pt="y8" px="x16" gap="y16">
      {mostraBlocoDeChegada ? (
        // Chegada da PORTA (Camada 3, §3): antes de ver as notas, o motorista
        // chega na parada — UMA vez, igual ao balcão. A lista de notas só
        // aparece depois (`paradaAtendida` vira true assim que a 1ª nota
        // entra em atendimento). PICKUP/TRANSFER/SERVICE nunca caem aqui —
        // `temEtapaPropriaAntesDoAtendimento` mantém o comportamento de hoje
        // (ver `useChegadaDaParada` e `resolveTemEtapaPropriaAntesDoAtendimento`).
        //
        // MESMA tela de chegada do fluxo de uma nota (`StopArrivalView`,
        // reusada de `EtapaInicial` — Camada 3, Task 4): mapa, tags de
        // tipo/horário, card do cliente com endereço completo e volumes,
        // botões e mensagem de bloqueio. Ganha só o selo de notas ao lado
        // das tags — o resto é idêntico de propósito, não uma versão
        // reduzida. Ações amarradas ao REPRESENTANTE do grupo (comentário
        // na declaração de `representanteDaParada`, em `useChegadaDaParada`).
        <StopArrivalView
          service={props.representanteDaParada}
          effectiveAddress={props.address}
          routeId={props.routeId}
          isEnRoute={props.isEnRoute}
          isStarting={props.isStarting}
          isStartingAttendance={props.isStartingAttendance}
          isStartBlocked={props.isStartBlocked}
          startBlockReason={props.startBlockReason}
          onGoToLocation={props.onGoToLocation}
          onArrived={props.onArrived}
          notasBadge={formatNotasLabel(pedidosDaParada.length, 0, false)}
        />
      ) : (
        <>
          <Box>
            <Text preset="text15" fontWeightPreset="semibold" color="colorTextPrimary">{customerName}</Text>
            <Text preset="text13" color="gray600">
              {notas.length} notas nesta parada — confirme uma de cada vez.
            </Text>
          </Box>

          <TransferOrderList
            paradas={notas}
            titulo={`Notas desta parada (${notas.length})`}
            openLabel="Abrir"
            notaFiscalDeCard={(nota, i) => resolveNotaFiscalLabel(pedidosDaParada[i])}
            statusDeCard={(nota) => nota.status}
            subtituloDeCard={(nota, i) => {
              const janela = nota.promisedStartISO || nota.promisedEndISO
                ? `Janela ${formatHHmm(nota.promisedStartISO)}–${formatHHmm(nota.promisedEndISO)}`
                : null;
              return formatResumoDaNota(i + 1, notas.length, janela);
            }}
            onOpen={props.onOpenNota}
            compartimentoDe={compartimentoDe}
          />
        </>
      )}
    </Box>
  );
}
