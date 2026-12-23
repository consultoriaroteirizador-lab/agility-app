import { useEffect, useMemo, useState } from 'react';
import { ScrollView, Image as RNImage, Platform } from 'react-native';

import { useQueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams } from 'expo-router';

import { erroDeRede, mensagemDaApi } from '@/api/apiErrorMessage';
import { Box, Button, Text, TouchableOpacityBox, ActivityIndicator, ScreenBase, Input, ServiceFlowTheme } from '@/components';
import { ButtonBack } from '@/components/Button/ButtonBack';
import type { OrderOccurrenceReasonResponse } from '@/domain/agility/order-occurrence-reason/dto';
import { useFindOccurrenceReasons } from '@/domain/agility/order-occurrence-reason/useCase';
import { resolvePedidosDaParada } from '@/domain/agility/routing/routeCalculations';
import type { ApplyOccurrenceRequest } from '@/domain/agility/service/dto';
import { serviceService } from '@/domain/agility/service/serviceService';
import { useFindOneService, useFindServicesByRoutingId, useGetServiceDraft, useRegisterOccurrence } from '@/domain/agility/service/useCase';
import { KEY_SERVICES, moneyChangedKeys, routeStopChangedKeys } from '@/domain/queryKeys';
import { getCurrentCoords } from '@/services/location/getCurrentCoords';
import { aguardarNoMaximo, vaiParaAFila } from '@/services/offline/runOrQueue';
import { useQueueRouteAction } from '@/services/offline/useQueueRouteAction';
import { loadOccurrenceReasonsMirror } from '@/services/storage/occurrenceReasonsStorage';
import { clearParadaDraft } from '@/services/storage/paradaDraftStorage';
import { useToastService } from '@/services/Toast/useToast';
import { measure } from '@/theme';

import { useDestinoAposNota } from '../_hooks/useDestinoAposNota';
import { useInsucessoDraft } from '../_hooks/useInsucessoDraft';
import { stampFlowFor, useStampedCapture } from '../_hooks/useStampedCapture';
import { clearParadaDraftEverywhere } from '../_utils/paradaDraftCleanup';

import { coordsParaOcorrencia } from './occurrenceLocation';
import { occurrenceOutcomeMessage } from './occurrenceOutcome';

function FalhaScreenContent() {
  const queryClient = useQueryClient();
  const { id, pid } = useLocalSearchParams<{ id: string; pid: string }>();
  const rotaId = id as string;
  const serviceId = pid as string;
  const { showToast } = useToastService();
  const queueRouteAction = useQueueRouteAction();

  const { service, isLoading: isLoadingService } = useFindOneService(serviceId || '');

  // Pedidos da MESMA PARADA que este serviço (Camada 2/3) — esta tela não tem
  // `ParadaProvider` (ver comentário em `useInsucessoDraft.ts`: "tela isolada,
  // sem ParadaProvider"), então busca a lista da rota e monta o grupo com a
  // MESMA função (`resolvePedidosDaParada`) que `ParadaContext` usa por baixo
  // — não uma derivação nova, só o mesmo dado buscado localmente. Precisa
  // disso para saber, ao registrar o insucesso, se a porta ainda tem outra
  // nota por trabalhar (Task 5, `useDestinoAposNota`).
  const { services: routeServices } = useFindServicesByRoutingId(service?.routingId || rotaId || '');
  const pedidosDaParada = useMemo(
    () => resolvePedidosDaParada(routeServices, serviceId),
    [routeServices, serviceId],
  );
  const navegarAposFecharNota = useDestinoAposNota(pedidosDaParada, serviceId, rotaId);

  // Carimbo da foto: vale o `stamp` do fluxo da nota. Sem `ParadaProvider` aqui,
  // a perna do TRANSFER vem do rascunho do servidor (mesma query que o
  // `useInsucessoDraft` já faz — o react-query dedupa).
  const { draft: serviceDraft } = useGetServiceDraft(serviceId);
  const carimbo = useStampedCapture(
    stampFlowFor(service?.serviceType, serviceDraft?.transferLeg),
    pedidosDaParada,
    serviceId,
  );
  // Carimbo em curso (GPS de até 5 s + desenho): câmera e "Registrar insucesso"
  // travados, senão a ocorrência seria registrada antes de a foto entrar.
  const [carimbando, setCarimbando] = useState(false);

  const {
    selectedReason,
    setSelectedReason,
    notes,
    setNotes,
    photos,
    addPhotos,
    removePhoto,
    clearDraft,
    getUploadedPhotoUrls,
  } = useInsucessoDraft(serviceId);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Vira `true` quando o insucesso foi registrado com sucesso — dispara o
  // `useEffect` abaixo que navega. Ver comentário no `useEffect`: só um FLAG
  // aqui, não o `setTimeout`/navegação direto no `onSuccess` da mutation,
  // porque a decisão de PARA ONDE ir depende de `pedidosDaParada` (via
  // `navegarAposFecharNota`), e esse dado só fica atualizado depois do
  // `refetchQueries` — que roda DEPOIS deste `onSuccess` retornar, não antes.
  const [insucessoRegistrado, setInsucessoRegistrado] = useState(false);

  const { reasons, isLoading: isLoadingReasons, isError: isReasonsError } = useFindOccurrenceReasons('LAST_MILE');
  const [mirror, setMirror] = useState<OrderOccurrenceReasonResponse[]>([]);
  useEffect(() => {
    if (reasons.length === 0 && isReasonsError) {
      loadOccurrenceReasonsMirror('LAST_MILE').then(m => setMirror(m ?? []));
    }
  }, [reasons.length, isReasonsError]);
  const options = reasons.length > 0 ? reasons : mirror;

  // Limpa motivo restaurado do rascunho que não existe mais no catálogo atual
  // (enum antigo pré-deploy ou motivo desativado no servidor). Só roda depois
  // que o catálogo carregou, senão apagaríamos uma seleção válida ainda não hidratada.
  useEffect(() => {
    if (options.length > 0 && selectedReason && !options.some(o => o.id === selectedReason)) {
      setSelectedReason(null);
    }
  }, [options, selectedReason, setSelectedReason]);

  // Limpa os rascunhos depois do registro (online ou na fila). `clearDraft` limpa só o
  // rascunho do formulário de insucesso. O rascunho da PARADA (etapa) também tem de sumir,
  // no aparelho e no servidor: sem isso a próxima tentativa do pedido reabria na etapa
  // desta (best-effort, nunca trava o fluxo; sem rede o servidor fica para depois).
  const limparRascunhos = async () => {
      try {
        await clearDraft();
      } catch {
        // best-effort: a limpeza da parada abaixo e a navegação seguem mesmo assim.
      }
      await clearParadaDraftEverywhere(serviceId, {
        clearLocal: clearParadaDraft,
        clearRemote: (sid) => serviceService.clearDraft(sid),
      });
  };

  const { registerOccurrenceAsync, isLoading: isRegisteringOccurrence } = useRegisterOccurrence({
    onSuccess: async (resp) => {
      const outcome = resp?.result?.occurrenceOutcome;
      if (outcome) {
        showToast({
          message: occurrenceOutcomeMessage(outcome, !!resp?.result?.awaitingReturn),
          type: ['FAILED_LIMIT', 'FAILED'].includes(outcome) ? 'error' : 'success',
        });
      }

      await limparRascunhos();

      // Invalidar queries relacionadas — inclui o /map-data, de onde sai a trava
      // do "Cheguei no retorno" (ver `routeStopChangedKeys`). Sem ele, o retorno
      // continuava vendo esta parada como pendente e o botão ficava morto.
      for (const queryKey of routeStopChangedKeys(rotaId, serviceId)) {
        void queryClient.invalidateQueries({ queryKey });
      }
      // Ponto de insucesso: cobrança em dinheiro tentada nesta parada pode ter virado
      // dívida antes da falha ser registrada. Fora de `routeStopChangedKeys` (ver
      // comentário em `src/domain/queryKeys.ts`) — chamada só aqui, no fechamento da nota.
      for (const queryKey of moneyChangedKeys()) {
        void queryClient.invalidateQueries({ queryKey });
      }

      // Aguardar refetch explícito para garantir que os dados sejam atualizados — com teto: se a rede cair
      // logo depois do registro a query pausa e a promessa só voltaria com a rede, travando a navegação.
      // Sem o refetch a tempo, o efeito abaixo decide de novo quando a lista chegar.
      await aguardarNoMaximo(queryClient.refetchQueries({ queryKey: [KEY_SERVICES, 'routing', rotaId] }), 3000);

      // NÃO navega aqui. `navegarAposFecharNota` foi capturado no closure
      // desta função no RENDER em que a mutation foi disparada — o `await`
      // acima atualiza o cache do react-query e pode re-renderizar o
      // componente com um `pedidosDaParada`/`navegarAposFecharNota` NOVOS, mas
      // este `onSuccess` já em execução continua com a versão VELHA no
      // closure. Chamar `navegarAposFecharNota()` diretamente aqui decidiria
      // com dado pré-refetch. Em vez disso, só sinaliza — o `useEffect`
      // abaixo roda no próximo render (já com o hook atualizado) e decide lá.
      setInsucessoRegistrado(true);
    },
    onError: (error) => {
      // Sem resposta do servidor: `handleSubmit` manda para a fila, sem toast de erro.
      if (erroDeRede(error)) return;
      setIsSubmitting(false);
      console.error('Erro ao marcar como insucesso:', error);
      showToast({ message: 'Não foi possível marcar o serviço como insucesso. Tente novamente.', type: 'error' });
    },
  });

  // Navegar após o insucesso ser registrado — Task 5: índice da parada (a
  // porta ainda tem outra nota por trabalhar) ou lista de paradas da rota
  // (era a última nota). MESMO padrão reativo que `entrega`/`coleta`/
  // `service` usam para o próprio redirect de sucesso: a decisão mora aqui,
  // não dentro do `onSuccess` da mutation (comentário acima), porque
  // `navegarAposFecharNota` está nas dependências — se `pedidosDaParada`
  // mudar (o refetch do `onSuccess` chegando, ou qualquer outro motivo)
  // enquanto este efeito ainda não disparou, o cleanup cancela o timer velho
  // e um novo roda com a closure fresca. Pequeno delay para dar tempo da UI
  // (toast) aparecer antes de sair da tela.
  useEffect(() => {
    if (insucessoRegistrado) {
      const timer = setTimeout(() => {
        navegarAposFecharNota();
      }, 500);
      return () => clearTimeout(timer);
    }
  }, [insucessoRegistrado, navegarAposFecharNota]);

  // Solicitar permissões de mídia
  useEffect(() => {
    (async () => {
      if (Platform.OS !== 'web') {
        await ImagePicker.requestMediaLibraryPermissionsAsync();
        await ImagePicker.requestCameraPermissionsAsync();
      }
    })();
  }, []);

  // Função para selecionar imagem da galeria
  const handlePickImage = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.8,
        allowsEditing: false,
      });

      if (!result.canceled && result.assets[0]) {
        addPhotos([result.assets[0]]);
      }
    } catch (error) {
      console.error('Erro ao selecionar imagem:', error);
      showToast({ message: 'Não foi possível selecionar a imagem.', type: 'error' });
    }
  };

  // Função para tirar foto com a câmera
  const handleTakePhoto = async () => {
    if (carimbando) return;
    try {
      const { status } = await ImagePicker.requestCameraPermissionsAsync();
      if (status !== 'granted') {
        showToast({ message: 'Precisamos de permissão para usar a câmera!', type: 'error' });
        return;
      }

      const result = await ImagePicker.launchCameraAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.8,
        allowsEditing: false,
      });

      if (!result.canceled && result.assets[0]) {
        if (!carimbo.processCapture) {
          addPhotos([result.assets[0]]);
          return;
        }
        setCarimbando(true);
        try {
          addPhotos([await carimbo.processCapture(result.assets[0])]);
        } finally {
          setCarimbando(false);
        }
      }
    } catch (error) {
      console.error('Erro ao tirar foto:', error);
      showToast({ message: 'Não foi possível tirar a foto.', type: 'error' });
    }
  };

  const handleSubmit = async () => {
    if (carimbando) return;
    // A hora do fato: o toque, antes do GPS (até 5 s) e da chamada que pode cair por timeout.
    const occurredAt = new Date().toISOString();
    // Só submete um motivo confirmado no catálogo CARREGADO. Cobre o caso
    // offline-nunca-cacheado + draft antigo (enum legado ou motivo desativado):
    // sem catálogo carregado, `options` é vazio e o guard de reset (efeito acima)
    // não roda — sem esta checagem, um `selectedReason` restaurado inválido
    // passaria e mandaria um occurrenceReasonId lixo pro backend.
    if (!selectedReason || !options.some((o) => o.id === selectedReason)) {
      showToast({ message: 'Por favor, selecione um motivo para o insucesso.', type: 'error' });
      return;
    }

    setIsSubmitting(true);

    // Fotos já foram enviadas incrementalmente pelo useInsucessoDraft — aqui só
    // colhemos as URLs S3 que já estão prontas em memória.
    const photoUrls = getUploadedPhotoUrls();

    const payload: ApplyOccurrenceRequest = {
      occurrenceReasonId: selectedReason,
    };

    if (notes.trim()) {
      payload.note = notes.trim();
    }

    if (photoUrls.length > 0) {
      payload.photoProof = photoUrls;
    }

    // GPS de onde a falha foi anotada — vira a localização da tentativa. É
    // best-effort: `getCurrentCoords` nunca lança e desiste em 5s, então a nota
    // segue sem localização quando a permissão é negada ou o sinal não vem.
    const localizacao = coordsParaOcorrencia(await getCurrentCoords());
    if (localizacao) {
      Object.assign(payload, localizacao);
    }

    // Sem rede, ou o registro caiu por rede: vai para a fila com o mesmo corpo (POST /services/:id/occurrence)
    // e a tela segue como em sucesso. A foto que não subiu vai do aparelho, depois das que já subiram.
    // Foto que ficou no aparelho sem rede ('offline') também vai pela fila, que a sobe antes de enviar: o registro
    // online a deixaria para trás (igual à conferência com foto local).
    const fotoSoNoAparelho = (photos as { __uploadStatus?: string }[]).some((p) => p.__uploadStatus === 'offline');
    if (!fotoSoNoAparelho && !vaiParaAFila(rotaId)) {
      try {
        await registerOccurrenceAsync({ id: serviceId, payload });
        return;
      } catch (error) {
        // Recusa do servidor: o `onError` já avisou e destravou o botão.
        if (!erroDeRede(error)) return;
      }
    }
    const fotosNoAparelho = (photos as { uri: string; __s3Url?: string; __localUri?: string }[])
      .filter((p) => !p.__s3Url && !p.uri.startsWith('http'))
      .map((p) => p.__localUri ?? p.uri);
    try {
      await queueRouteAction({
        kind: 'SERVICE_OCCURRENCE',
        routingId: rotaId,
        serviceId,
        payload: { ...payload },
        ...(fotosNoAparelho.length > 0 ? { localFiles: [{ field: 'photoProof' as const, uris: fotosNoAparelho }] } : {}),
        occurredAt,
      });
    } catch (error) {
      setIsSubmitting(false);
      showToast({ message: mensagemDaApi(error, 'Não foi possível marcar o serviço como insucesso. Tente novamente.'), type: 'error' });
      return;
    }
    // A projeção local já marca a parada como insucesso na lista da rota, de onde sai o destino.
    await limparRascunhos();
    setInsucessoRegistrado(true);
  };

  if (isLoadingService) {
    return (
      <Box flex={1} justifyContent="center" alignItems="center">
        <ActivityIndicator />
        <Text mt="y16">Carregando...</Text>
      </Box>
    );
  }

  return (
    <ScreenBase buttonLeft={<ButtonBack />} title={
      <Text preset="textTitleScreen" >
        Registrar insucesso
      </Text>
    }>
      <Box flex={1} backgroundColor="white">
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32 }}>

          <Box gap="y24" pt="y16">
            <Box>
              <Text preset="text16" fontWeightPreset='semibold' color="colorTextPrimary" mb="y12">
                Motivo do insucesso *
              </Text>
              {isLoadingReasons && options.length === 0 ? (
                <Box py="y16" alignItems="center">
                  <ActivityIndicator />
                </Box>
              ) : options.length === 0 ? (
                <Text preset="text14" color="gray400">
                  Não foi possível carregar os motivos — conecte-se uma vez ou peça para configurar na plataforma.
                </Text>
              ) : (
                <Box gap="y8">
                  {options.map((reason) => (
                    <TouchableOpacityBox
                      key={reason.id}
                      onPress={() => setSelectedReason(reason.id)}
                      flexDirection="row"
                      alignItems="center"
                      gap="x12"
                      p="y16"
                      borderWidth={measure.m2}
                      borderColor={selectedReason === reason.id ? 'primary100' : 'gray200'}
                      borderRadius="s12"
                      backgroundColor={selectedReason === reason.id ? 'primary10' : 'white'}
                    >
                      <Box
                        width={measure.x24}
                        height={measure.y24}
                        borderRadius="s12"
                        borderWidth={measure.m2}
                        borderColor={selectedReason === reason.id ? 'primary100' : 'gray400'}
                        backgroundColor={selectedReason === reason.id ? 'primary100' : 'transparent'}
                        justifyContent="center"
                        alignItems="center"
                      >
                        {selectedReason === reason.id && (
                          <Box width={measure.x12} height={measure.y12} borderRadius="s6" backgroundColor="white" />
                        )}
                      </Box>
                      <Text preset="text16" color="colorTextPrimary" fontWeight={selectedReason === reason.id ? '500' : '400'}>
                        {reason.name}
                      </Text>
                    </TouchableOpacityBox>
                  ))}
                </Box>
              )}
            </Box>

            <Box>
              <Text preset="text16" fontWeightPreset='semibold' color="colorTextPrimary" mb="y8">
                Observações
              </Text>
              <Input
                value={notes}
                onChangeText={setNotes}
                placeholder="Descreva o que aconteceu, dificuldades encontradas ou observações adicionais"
                multiline
                numberOfLines={4}
                height={measure.y100}

              />
            </Box>

            <Box>
              <Text preset="text16" fontWeightPreset='semibold' color="colorTextPrimary" mb="y12">
                Fotos (opcional)
              </Text>
              <Box flexDirection="row" gap="x12" flexWrap="wrap" mb="y12">
                {photos.map((foto, index) => (
                  <Box key={index} position="relative">
                    <RNImage
                      source={{ uri: foto.uri }}
                      style={{
                        width: 70,
                        height: 70,
                        borderRadius: 8,
                      }}
                      resizeMode="cover"
                    />
                    <TouchableOpacityBox
                      position="absolute"
                      top={-8}
                      right={-8}
                      width={measure.x24}
                      height={measure.y24}
                      backgroundColor="redError"
                      borderRadius="s12"
                      justifyContent="center"
                      alignItems="center"
                      onPress={() => removePhoto(index)}
                    >
                      <Text color="white" preset="text12">×</Text>
                    </TouchableOpacityBox>
                    {foto.__uploadStatus === 'uploading' && (
                      <Box
                        position="absolute"
                        bottom={0}
                        left={0}
                        right={0}
                        backgroundColor="overlayBlack70"
                        borderBottomLeftRadius="s8"
                        borderBottomRightRadius="s8"
                        alignItems="center"
                        py="y4"
                      >
                        <Text color="white" preset="text12" fontWeightPreset="bold">Enviando…</Text>
                      </Box>
                    )}
                    {foto.__uploadStatus === 'failed' && (
                      <Box
                        position="absolute"
                        bottom={0}
                        left={0}
                        right={0}
                        backgroundColor="redError"
                        borderBottomLeftRadius="s8"
                        borderBottomRightRadius="s8"
                        alignItems="center"
                        py="y4"
                      >
                        <Text color="white" preset="text12" fontWeightPreset="bold">Falhou</Text>
                      </Box>
                    )}
                  </Box>
                ))}
                <Box flexDirection="row" gap="x8">
                  {/* Carimbo ligado: a foto só sai da câmera (a da galeria não teria carimbo). */}
                  {!carimbo.enabled && (
                    <TouchableOpacityBox
                      width={measure.x70}
                      height={measure.y70}
                      borderWidth={measure.m1}
                      borderColor="gray300"
                      borderRadius="s8"
                      justifyContent="center"
                      alignItems="center"
                      onPress={handlePickImage}
                    >
                      <Text preset="text24" color="gray400">+</Text>
                    </TouchableOpacityBox>
                  )}
                  <TouchableOpacityBox
                    width={measure.x70}
                    height={measure.y70}
                    borderWidth={measure.m1}
                    borderColor="primary100"
                    borderRadius="s8"
                    justifyContent="center"
                    alignItems="center"
                    onPress={handleTakePhoto}
                    disabled={carimbando}
                    testID="insucesso-camera"
                  >
                    {carimbando ? <ActivityIndicator /> : <Text preset="text20" color="primary100">📷</Text>}
                  </TouchableOpacityBox>
                </Box>
              </Box>
              <Text preset="text13" color="gray400">
                Máximo de 10 fotos
              </Text>
            </Box>

            <Box mt="y16">
              <Button
                title={isRegisteringOccurrence || isSubmitting ? 'Registrando...' : 'Registrar insucesso'}
                onPress={handleSubmit}
                disabled={carimbando || isRegisteringOccurrence || isSubmitting || !selectedReason || !options.some((o) => o.id === selectedReason)}
                width={measure.x330}
              />
            </Box>
          </Box>
        </ScrollView>

        {carimbo.canvas}
      </Box>
    </ScreenBase>

  );
}

/**
 * Nota de SERVIÇO usa o laranja nas ações — ver `ServiceFlowTheme`.
 * Mesmo `useFindOneService` do conteúdo (react-query dedupa), só que aqui
 * fora para o tema envolver a tela inteira.
 */
export default function FalhaScreen() {
  const { pid } = useLocalSearchParams<{ id: string; pid: string }>();
  const { service } = useFindOneService((pid as string) || '');

  return (
    <ServiceFlowTheme serviceType={service?.serviceType}>
      <FalhaScreenContent />
    </ServiceFlowTheme>
  );
}
