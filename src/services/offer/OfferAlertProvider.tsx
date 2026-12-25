import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Modal, Platform, Vibration } from 'react-native';

import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';

import { erroTransitorio } from '@/api/apiErrorMessage';
import { useUserLocation } from '@/app/(auth)/(tabs)/rotas-detalhadas/[id]/parada/[pid]/_hooks/useUserLocation';
import { Box, Button, Text, TextButton } from '@/components';
import { Toast } from '@/components/Toast/Toast';
import { useFindOneDriver } from '@/domain/agility/driver/useCase';
import { segundosAteExpirar } from '@/domain/agility/offer/offerExpiry';
import {
  activeOffer,
  addOffer,
  applySilenced,
  dropOffer,
  forgetSilenced,
  precisaDeTique,
  pruneExpired,
  rememberSilenced,
  syncWithBroadcasting,
} from '@/domain/agility/offer/offerStore';
import type { OfferPayload, PendingOffer, SilencedOffers } from '@/domain/agility/offer/offerStore';
import { resumoDaOferta } from '@/domain/agility/offer/resumoOferta';
import { payloadDeAceite, useAcceptRouting, useFindBroadcastingRoutings } from '@/domain/agility/routing/useCase';
import { useAppSafeArea } from '@/hooks';
import { useAuthCredentialsService } from '@/services/authCredentials/useAuthCredentialsService';
import { KEY_OFERTAS, desfechoDoAceite, recusadoPorNaoTransmitir } from '@/services/offer/acceptOfferError';
import { avisarSeSemInternet } from '@/services/offline/runOrQueue';
import { useToastService } from '@/services/Toast/useToast';
import { measure } from '@/theme';

// ─── Formatadores ────────────────────────────────────────────────────────────
// Replicados minimamente de `(tabs)/ofertas/index.tsx` (não exportados de lá).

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

// ─── Contexto ────────────────────────────────────────────────────────────────

interface OfferAlertContextValue {
  pushOffer: (offer: OfferPayload) => void;
  /**
   * O alerta de oferta está na tela. O banner de notificação in-app (NotificationBannerProvider)
   * lê isto para esperar: a oferta tem prioridade e o banner só aparece depois dela.
   */
  alertaVisivel: boolean;
}

const OfferAlertContext = createContext<OfferAlertContextValue>({ pushOffer: () => {}, alertaVisivel: false });

export const useOfferAlert = () => useContext(OfferAlertContext);

// ─── Provider ────────────────────────────────────────────────────────────────

/**
 * Popup global de oferta de uberização. Fica montado acima de toda a árvore
 * autenticada para que uma oferta que chegue via WebSocket apareça sobre
 * qualquer tela (não só na tab Ofertas). Ver Task B2a (WS) e B2b (offerStore).
 */
export function OfferAlertProvider({ children }: { children: React.ReactNode }) {
  const { bottom } = useAppSafeArea();
  const { showToast } = useToastService();
  const { userAuth } = useAuthCredentialsService();
  const driverId = userAuth?.driverId;
  const { driver } = useFindOneDriver(driverId);
  const isAvailable = !!driver?.isAvailable;
  const { userLocation } = useUserLocation();
  const { acceptRoutingAsync, isLoading } = useAcceptRouting();
  const queryClient = useQueryClient();

  const [offers, setOffers] = useState<PendingOffer[]>([]);
  // Memória das ofertas que o motorista já dispensou neste aparelho — por
  // "Ver detalhes" ou por "Recusar". Um conceito só: dispensar é parar de
  // alertar. Vive FORA da fila de propósito: a fila é volátil (ver o efeito
  // de disponibilidade), a memória não.
  const [silenced, setSilenced] = useState<SilencedOffers>({});
  const [now, setNow] = useState(() => Date.now());

  // Gating: só empilha oferta se o motorista estiver disponível.
  const pushOffer = useCallback((offer: OfferPayload) => {
    if (!isAvailable) return;
    // Defensivo: normaliza o id caso o backend mande `routingId` em vez de `id`.
    const normalized: OfferPayload = { ...offer, id: offer.id ?? (offer as { routingId?: string }).routingId };
    if (!normalized.id) return;
    setOffers((list) => addOffer(list, normalized, Date.now()));
  }, [isAvailable]);

  // Fallback de polling: enquanto o motorista estiver disponível, busca ofertas
  // em broadcasting periodicamente (o hook faz refetchInterval). Complementa o
  // WebSocket (dedup por id em `addOffer` cobre a sobreposição WS+poll).
  const { routings: broadcastRoutings, dataUpdatedAt: broadcastDataUpdatedAt } = useFindBroadcastingRoutings(
    {
      driverLatitude: userLocation?.coords.latitude,
      driverLongitude: userLocation?.coords.longitude,
    },
    { pollWhileAvailable: isAvailable },
  );

  useEffect(() => {
    (broadcastRoutings ?? []).forEach((r) => pushOffer({
      id: r.id,
      code: r.code ?? undefined,
      offerExpiresAt: r.offerExpiresAt ?? null,
      totalServices: r.totalServices ?? undefined,
      totalDistanceKm: r.totalDistanceKm ?? undefined,
      totalDurationMinutes: r.totalDurationMinutes ?? undefined,
      totalValue: r.totalValue ?? undefined,
    }));
  }, [broadcastRoutings, pushOffer]);

  // A divulgação manda: o que saiu do broadcasting sai da fila e da memória.
  useEffect(() => {
    if (!broadcastDataUpdatedAt) return;
    const ids = new Set((broadcastRoutings ?? []).map((r) => r.id));
    setOffers((list) => syncWithBroadcasting(list, {}, ids, broadcastDataUpdatedAt).list);
    setSilenced((memory) => syncWithBroadcasting([], memory, ids, broadcastDataUpdatedAt).memory);
  }, [broadcastRoutings, broadcastDataUpdatedAt]);

  // Tick de 1s: expira ofertas vencidas e atualiza o contador regressivo.
  // Só roda enquanto houver o que envelhecer de verdade. Sem `offerExpiresAt`
  // (backend atual) a fila não expira sozinha (`expiresAtOf` é Infinity) e um
  // motorista indisponível não faz poll — sem este gate seletivo, o tique
  // corria a sessão inteira após o primeiro Recusar/"Ver detalhes" (a memória
  // ficava com `until: Infinity`, que nunca terminava de envelhecer).
  const tiqueNecessario = precisaDeTique(offers, silenced);
  useEffect(() => {
    if (!tiqueNecessario) return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      setOffers((list) => pruneExpired(list, t));
    }, 1000);
    return () => clearInterval(timer);
  }, [tiqueNecessario]);

  // Esquece as ofertas dispensadas cujo prazo passou (e renova o prazo das que
  // seguem na fila), para a memória não crescer sem limite. Não referencia
  // `silenced`: o updater lê a memória fresca e `forgetSilenced` devolve a
  // mesma referência quando nada muda, então o React corta o re-render e isto
  // não vira laço.
  useEffect(() => {
    setSilenced((memory) => forgetSilenced(memory, offers, now));
  }, [offers, now]);

  // Se o motorista deixar de estar disponível, descarta a fila inteira: uma
  // oferta pendente não deve continuar visível/aceitável fora de disponibilidade.
  // A memória do que ele já dispensou sobrevive de propósito — senão a mesma
  // oferta reentraria pelo próximo poll sem o silêncio, e o alerta reabriria
  // por cima da tela de detalhe que ele foi justamente ver.
  useEffect(() => {
    if (!isAvailable) setOffers([]);
  }, [isAvailable]);

  // Fila efetiva: a memória reaplica o silêncio às ofertas que reentraram.
  const fila = useMemo(() => applySilenced(offers, silenced), [offers, silenced]);
  const current = activeOffer(fila);
  const secondsLeft = current ? segundosAteExpirar(current.offerExpiresAt, now) : null;

  // Vibra ao surgir uma nova oferta ativa (som customizado fica para follow-up;
  // o som do sistema já toca via a push em background).
  useEffect(() => {
    if (current?.id) {
      Vibration.vibrate(Platform.OS === 'ios' ? [0, 400, 200, 400] : 600);
    }
  }, [current?.id]);

  // Recusar é LOCAL POR DECISÃO DO PRODUTO, não por falta de endpoint: vale só
  // neste aparelho, a rota segue em broadcasting para os outros motoristas e
  // continua visível na aba Ofertas deste (que é alimentada pela query de
  // broadcasting, não por esta fila). O backend tem um `RespondOfferDto` órfão,
  // com campo de motivo, desenhado e nunca ligado — NÃO o ligue aqui achando
  // que é um esquecimento; recusar não notifica o backend de propósito.
  //
  // Reusa a mesma memória do "Ver detalhes": dispensar é dispensar. Sem ela, o
  // poll de 25s reempilhava a oferta e o alerta voltava — o sistema insistindo
  // no que o motorista acabou de recusar.
  const onRecusar = useCallback(() => {
    if (!current) return;
    setSilenced((memory) => rememberSilenced(memory, current, Date.now()));
  }, [current]);

  // "Ver detalhes": fecha o alerta SEM recusar. A oferta é silenciada (segue na
  // fila, válida e aceitável) e o motorista decide na tela de detalhe, que já
  // tem mapa, paradas, Aceitar e Recusar. Sem o silêncio, o polling de
  // `useFindBroadcastingRoutings` reempilharia a oferta e o popup voltaria por
  // cima da própria tela que ele foi ver. Registrar na memória — e não marcar a
  // fila — é o que faz o silêncio sobreviver ao esvaziamento por disponibilidade.
  const onVerDetalhes = useCallback(() => {
    if (!current) return;
    const offerId = current.id;
    setSilenced((memory) => rememberSilenced(memory, current, Date.now()));
    router.push(`/(auth)/(tabs)/ofertas/${offerId}`);
  }, [current]);

  const onAceitar = useCallback(async () => {
    if (!current) return;
    // O aceite precisa do servidor na hora: sem rede não tenta, e a oferta continua na fila do popup.
    if (avisarSeSemInternet(showToast)) return;
    const offerId = current.id;
    try {
      await acceptRoutingAsync({
        routingId: offerId,
        payload: payloadDeAceite(userLocation, current.totalValue),
      });
      setOffers((list) => dropOffer(list, offerId));
      showToast({ message: 'Rota aceita com sucesso', type: 'success' });
      router.push('/(auth)/(tabs)');
    } catch (error: unknown) {
      // Erro transitório (rede OU 5xx do servidor): o estado da oferta não
      // mudou de verdade — ela continua válida, fica na fila para tentar de
      // novo. Falta de transmissão também: o motorista liga a localização e
      // tenta de novo. Uma resposta definitiva do servidor (409 tomada, 400
      // regra): sai da fila.
      const continuaNoPopup = erroTransitorio(error) || recusadoPorNaoTransmitir(error);
      if (!continuaNoPopup) setOffers((list) => dropOffer(list, offerId));
      const { mensagem, ofertaFora } = desfechoDoAceite(error);
      // Oferta retirada, vencida ou tomada (M2 do item 7): a lista recarrega já, sem esperar o poll.
      if (ofertaFora) void queryClient.invalidateQueries({ queryKey: [...KEY_OFERTAS] });
      // Com o popup aberto, no topo: embaixo cobriria o "Aceitar".
      showToast({ message: mensagem, type: 'error', ...(continuaNoPopup ? { position: 'top' as const } : {}) });
    }
  }, [current, acceptRoutingAsync, userLocation, showToast, queryClient]);

  // Evita recriar o objeto de contexto a cada render (o tique de 1s, quando
  // ativo, re-renderiza este provider várias vezes por minuto) — sem isto,
  // todo consumidor de `useOfferAlert()` re-renderizava junto.
  const alertaVisivel = !!current && isAvailable;
  const contextValue = useMemo(() => ({ pushOffer, alertaVisivel }), [pushOffer, alertaVisivel]);

  return (
    <OfferAlertContext.Provider value={contextValue}>
      {children}

      <Modal
        animationType="slide"
        transparent
        visible={alertaVisivel}
        onRequestClose={onRecusar}
      >
        <Box flex={1} justifyContent="flex-end" backgroundColor="blackOpaque">
          <Box
            backgroundColor="white"
            borderTopStartRadius="s20"
            borderTopEndRadius="s20"
            padding="y20"
            style={{ paddingBottom: bottom + 16 }}
          >
            {current && (
              <>
                {secondsLeft !== null && (
                  <Box
                    alignSelf="flex-start"
                    borderWidth={measure.m1}
                    borderColor="primary100"
                    borderRadius="s20"
                    px="x12"
                    py="y4"
                    mb="y12"
                  >
                    <Text preset="text13" color={secondsLeft === 0 ? 'redError' : 'primary100'}>
                      Oferta sumirá: {formatarTimer(secondsLeft)}
                    </Text>
                  </Box>
                )}

                <Text preset="text18" fontWeight="700" color="colorTextPrimary" mb="y4">
                  Nova oferta de rota
                </Text>
                <Text preset="text14" color="gray400" mb="y12">
                  {resumoDaOferta(current)}
                </Text>
                <Text preset="text24" color="primary100" fontWeight="700" mb="y20">
                  {formatarPreco(current.totalValue)}
                </Text>

                <Box flexDirection="row" gap="x12">
                  <Button
                    flex={1}
                    preset="outline"
                    title="Recusar"
                    onPress={onRecusar}
                    disabled={isLoading}
                  />
                  <Button
                    flex={1}
                    title="Aceitar"
                    iconName="check-circle"
                    onPress={onAceitar}
                    disabled={isLoading || secondsLeft === 0}
                  />
                </Box>

                {/* Terceira ação, secundária: não compete com Aceitar/Recusar. */}
                <Box alignItems="center" mt="y16">
                  <TextButton
                    preset="textPrimaryUnderline"
                    title="Ver detalhes"
                    onPress={onVerDetalhes}
                    disabled={isLoading}
                    hitSlop={{ top: 8, bottom: 8, left: 16, right: 16 }}
                  />
                </Box>
              </>
            )}
          </Box>
          {/* O <Toast /> da raiz fica atrás do Modal nativo: sem este, o motivo da recusa não aparece. */}
          <Toast />
        </Box>
      </Modal>
    </OfferAlertContext.Provider>
  );
}
