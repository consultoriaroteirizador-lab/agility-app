import { useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView } from 'react-native';

import { useIsFocused } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';

import { ActivityIndicator, Box, Button, ScreenBase, Text, TouchableOpacityBox } from '@/components';
import { Icon } from '@/components/Icon/Icon';
import { useFindOneDriver } from '@/domain/agility/driver/useCase';
import { segundosAteExpirar } from '@/domain/agility/offer/offerExpiry';
import { payloadDeAceite, useAcceptRouting, useFindBroadcastingRoutings } from '@/domain/agility/routing/useCase';
import { useAuthCredentialsService } from '@/services';
import { KEY_OFERTAS, desfechoDoAceite } from '@/services/offer/acceptOfferError';
import { avisarSeSemInternet } from '@/services/offline/runOrQueue';
import { useToastService } from '@/services/Toast/useToast';
import { measure } from '@/theme';

import { useUserLocation } from '../rotas-detalhadas/[id]/parada/[pid]/_hooks/useUserLocation';

// ─── Tipos ───────────────────────────────────────────────────────────────────

interface OfertaAdaptada {
  id: string;
  /** Segundos até expirar. `null` = sem prazo definido (oferta NÃO expira no app). */
  tempoExpirarSegundos: number | null;
  servicosCount: number;
  distancia: string;
  tempo: string;
  preco: string;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function formatarDistancia(km: number | null | undefined): string {
  if (!km) return '0 km';
  return `${km.toFixed(1).replace('.', ',')} km`;
}

function formatarTempo(minutos: number | null | undefined): string {
  if (!minutos) return '0min';
  if (minutos < 60) return `${Math.round(minutos)}min`;
  const horas = Math.floor(minutos / 60);
  const mins = Math.round(minutos % 60);
  return mins > 0 ? `${horas}h ${mins}min` : `${horas}h`;
}

function formatarPreco(valor: number | null | undefined): string {
  // null = frete não informado (oferta interna pode não ter). "R$ 0,00" afirmava um valor que não existe.
  if (valor == null) return 'Não definido';
  return `R$ ${valor.toFixed(2).replace('.', ',')}`;
}

function formatarTimer(segundos: number): string {
  if (segundos <= 0) return 'Expirada';
  const mins = Math.floor(segundos / 60);
  const secs = segundos % 60;
  if (mins > 0) return `${mins}min ${String(secs).padStart(2, '0')}s`;
  return `${segundos}s`;
}

// ─── Componente de Card ───────────────────────────────────────────────────────

interface OfertaCardProps {
  oferta: OfertaAdaptada;
  onPress: () => void;
  onAceitar: () => void;
  isAccepting: boolean;
}

function OfertaCard({ oferta, onPress, onAceitar, isAccepting }: OfertaCardProps) {
  const [segundos, setSegundos] = useState<number | null>(oferta.tempoExpirarSegundos);

  useEffect(() => {
    // Sem prazo (null) → não roda contagem regressiva.
    if (segundos === null || segundos <= 0) return;
    const interval = setInterval(() => setSegundos((s) => (s === null ? null : s - 1)), 1000);
    return () => clearInterval(interval);
  }, [segundos]);

  // Só é "expirado" quando há um prazo real que chegou a zero. Sem prazo (null)
  // NUNCA bloqueia o Aceitar.
  const expirado = segundos !== null && segundos <= 0;
  const temPrazo = segundos !== null;

  return (
    <TouchableOpacityBox
      backgroundColor="white"
      borderRadius="s16"
      borderWidth={measure.m1}
      borderColor="gray200"
      mb="y12"
      overflow="hidden"
      onPress={onPress}
    >
      {/* Timer — só aparece quando há um prazo real de expiração */}
      {temPrazo && (
        <>
          <Box px="x16" pt="y16" pb="y12">
            <Box
              alignSelf="flex-start"
              borderWidth={measure.m1}
              borderColor="primary100"
              borderRadius="s20"
              px="x12"
              py="y4"
            >
              <Text preset="text13" color={expirado ? 'redError' : 'primary100'}>
                Oferta sumirá: {formatarTimer(segundos as number)}
              </Text>
            </Box>
          </Box>

          {/* Divisor */}
          <Box height={measure.m1} backgroundColor="gray100" />
        </>
      )}

      {/* Timeline */}
      <Box px="x16" py="y16" gap="y4">
        {/* Origem */}
        <Box flexDirection="row" alignItems="center" gap="x12">
          <Box alignItems="center" width={measure.x32}>
            <Box
              width={measure.x32}
              height={measure.y32}
              borderRadius="s16"
              borderWidth={measure.m2}
              borderColor="primary100"
              backgroundColor="white"
              justifyContent="center"
              alignItems="center"
            >
              <Icon name="home" size={16} color="primary100" />
            </Box>
          </Box>
          <Text preset="text14" color="gray500">
            Origem
          </Text>
        </Box>

        {/* Linha conectora */}
        <Box
          width={measure.x2}
          height={measure.y24}
          backgroundColor="gray300"
          ml="l14"
        />

        {/* Destino / Serviços */}
        <Box flexDirection="row" alignItems="flex-start" gap="x12">
          <Box alignItems="center" width={measure.x32}>
            <Box
              width={measure.x32}
              height={measure.y32}
              borderRadius="s16"
              borderWidth={measure.m2}
              borderColor="gray300"
              backgroundColor="white"
              justifyContent="center"
              alignItems="center"
            >
              <Icon name="arrow-forward" size={16} color="gray500" />
            </Box>
          </Box>
          <Box flex={1}>
            <Text preset="text16" fontWeight="700" color="colorTextPrimary">
              Serviços
            </Text>
            <Box flexDirection="row" alignItems="center" gap="x4" mt="y2">
              <Text preset="text13" color="gray400">
                {oferta.servicosCount} paradas
              </Text>
              <Text preset="text13" color="gray400"> · </Text>
              <Text preset="text13" color="primary100">
                Ver Rota
              </Text>
            </Box>
          </Box>
        </Box>
      </Box>

      {/* Divisor */}
      <Box height={measure.m1} backgroundColor="gray100" />

      {/* Rodapé */}
      <Box
        px="x16"
        py="y16"
        flexDirection="row"
        alignItems="center"
        justifyContent="space-between"
      >
        <Box>
          <Text preset="text14" color="colorTextPrimary" fontWeightPreset='semibold'>
            Percurso
          </Text>
          <Text preset="text13" color="gray400" mt="y2">
            {oferta.distancia} · {oferta.tempo}
          </Text>
          <Text preset="text13" color="gray400" mt="y4">
            Frete
          </Text>
          <Text preset="text18" color="primary100" fontWeight="700">
            {oferta.preco}
          </Text>
        </Box>

        <Button
          title="Aceitar"
          onPress={onAceitar}
          disabled={isAccepting || expirado}
          iconName='check-circle'
          width={measure.x120}
        />
      </Box>
    </TouchableOpacityBox>
  );
}

// ─── Tela Principal ───────────────────────────────────────────────────────────

export default function OfertasScreen() {
  const { showToast } = useToastService();
  const queryClient = useQueryClient();
  const [acceptingId, setAcceptingId] = useState<string | null>(null);

  const { acceptRouting, isLoading: isAcceptingRoute } = useAcceptRouting({
    onSuccess: () => {
      showToast({ message: 'Rota aceita com sucesso', type: 'success' });
      router.push('/(auth)/(tabs)');
    },
    onError: (error: unknown) => {
      const { mensagem, ofertaFora } = desfechoDoAceite(error, 'Erro ao aceitar rota');
      if (ofertaFora) void queryClient.invalidateQueries({ queryKey: [...KEY_OFERTAS] });
      showToast({ message: mensagem, type: 'error' });
    },
  });

  // Limpa o acceptingId quando o loading termina
  useEffect(() => {
    if (!isAcceptingRoute && acceptingId) {
      setAcceptingId(null);
    }
  }, [isAcceptingRoute, acceptingId]);

  const router = useRouter();
  const { userLocation, isLoading: isLoadingLocation, error: erroLocalizacao } = useUserLocation();

  // O polling de 60s só faz sentido com a aba em foco — desfocada, ninguém
  // está olhando a lista, e o app continuaria batendo em /broadcasting à toa
  // (o OfferAlertProvider, montado a sessão toda, já cobre o alerta global).
  const isFocused = useIsFocused();
  const { routings, isLoading, isError, refetch, isRefetching } = useFindBroadcastingRoutings(
    {
      driverLatitude: userLocation?.coords.latitude,
      driverLongitude: userLocation?.coords.longitude,
    },
    { refetchIntervalMs: isFocused ? 60_000 : undefined },
  );

  const { userAuth } = useAuthCredentialsService();
  const { driver } = useFindOneDriver(userAuth?.driverId);
  const motoristaIndisponivel = driver?.isAvailable === false;

  const onRefresh = () => {
    refetch();
  };
  // Tempo real: o alerta + invalidação da lista de ofertas ficam no
  // LocationTrackingProvider (dono global do socket /monitoring). Quando uma
  // oferta chega, ele invalida a query de broadcasting e esta tela, se montada,
  // re-busca sozinha via React Query.


  // TODO: substituir por store real
  const ofertasAceitas: string[] = [];

  const ofertas = useMemo<OfertaAdaptada[]>(() => {
    return routings
      .filter((r) => !ofertasAceitas.includes(r.id))
      .map((routing) => ({
        id: routing.id,
        tempoExpirarSegundos: segundosAteExpirar(routing.offerExpiresAt, Date.now()),
        servicosCount: routing.totalServices || 0,
        distancia: formatarDistancia(routing.totalDistanceKm),
        tempo: formatarTempo(routing.totalDurationMinutes),
        preco: formatarPreco(routing.totalValue),
      }));
  }, [routings]);

  const handleAceitar = (routingId: string) => {
    // O aceite precisa do servidor na hora (outra pessoa pode pegar a oferta): sem rede não tenta.
    if (avisarSeSemInternet(showToast)) return;
    setAcceptingId(routingId);
    const totalValue = routings.find((r) => r.id === routingId)?.totalValue;
    acceptRouting({
      routingId,
      payload: payloadDeAceite(userLocation, totalValue),
    });
  };

  if (isLoading || isLoadingLocation) {
    return (
      <Box flex={1} justifyContent="center" alignItems="center">
        <ActivityIndicator />
        <Text mt="y16">Carregando ofertas...</Text>
      </Box>
    );
  }

  // Backend novo devolve `[]` pra motorista indisponível ou CNH vencida — sem esse
  // aviso a lista vazia parecia "sem ofertas", quando na verdade é "você não está
  // visível pro sistema de ofertas".
  const mensagemVazia = motoristaIndisponivel
    ? 'Você está indisponível. Fique disponível na tela inicial para ver ofertas.'
    : 'Nenhuma oferta disponível no momento.';

  return (
    <ScreenBase title={<Text preset="textTitleScreen">Ofertas de serviços</Text>}>
      {!!erroLocalizacao && (
        <Box px="x16" pt="y12">
          <Text preset="text13" color="gray600">
            Ative a localização para ver as ofertas perto de você. Sem ela, algumas ofertas podem ser recusadas no aceite.
          </Text>
        </Box>
      )}

      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingTop: 12, paddingBottom: 24 }}
        refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={onRefresh} />}
      >
        {isError ? (
          <Box py="y32" alignItems="center" px="x16">
            <Icon name="local-shipping" size={measure.m48} color="gray300" />
            <Text preset="text14" color="gray400" textAlign="center" mt="y16">
              Não foi possível carregar as ofertas.
            </Text>
            <Button title="Tentar novamente" onPress={() => refetch()} mt="y16" />
          </Box>
        ) : ofertas.length === 0 ? (
          <Box py="y32" alignItems="center" px="x16">
            <Icon name="local-shipping" size={measure.m48} color="gray300" />
            <Text preset="text14" color="gray400" textAlign="center" mt="y16">
              {mensagemVazia}
            </Text>
          </Box>
        ) : (
          <Box gap="y4">
            {ofertas.map((oferta) => (
              <OfertaCard
                key={oferta.id}
                oferta={oferta}
                onPress={() => router.push(`/(auth)/(tabs)/ofertas/${oferta.id}`)}
                onAceitar={() => handleAceitar(oferta.id)}
                isAccepting={isAcceptingRoute && acceptingId === oferta.id}
              />
            ))}
          </Box>
        )}
      </ScrollView>
    </ScreenBase>
  );
}