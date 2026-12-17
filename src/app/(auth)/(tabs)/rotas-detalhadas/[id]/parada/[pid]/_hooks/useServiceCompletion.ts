import { useCallback, useEffect, useMemo, useRef } from 'react';

import { useQueryClient } from '@tanstack/react-query';

import { erroDeRede, mensagemDaApi } from '@/api/apiErrorMessage';
import { requirementsForServiceType, ServiceFlowType } from '@/domain/agility/company/completionRequirements';
import { offlineCodeBlock, resolveCodeRequirement } from '@/domain/agility/service/codeGate';
import type { ServiceCompletionDetailsRequest } from '@/domain/agility/service/dto/request/service-completion-details.request';
import { base64ToTempFile, uploadServicePhotoUris } from '@/domain/agility/service/serviceUploadUtils';
import { useCompleteServiceWithDetails } from '@/domain/agility/service/useCase';
import { moneyChangedKeys, routeStopChangedKeys } from '@/domain/queryKeys';
import { getCurrentCoords } from '@/services/location/getCurrentCoords';
import type { RouteActionFileField } from '@/services/offline/routeActions';
import { AINDA_ENVIANDO, esperarFilaDaRota, semInternet, vaiParaAFila } from '@/services/offline/runOrQueue';
import { useQueueRouteAction } from '@/services/offline/useQueueRouteAction';
import { useToastService } from '@/services/Toast/useToast';
import { parseBRLToCents } from '@/utils/parseCurrency';

import { useParada } from '../_context/ParadaContext';
import { validateCompletion } from '../_utils/completionValidation';

import { useServiceUpload, type PhotoAsset } from './useServiceUpload';

const isBase64 = (value: string | null | undefined): value is string => !!value && value.startsWith('data:');

/** A chave da foto que já subiu; `undefined` para a que ainda está só no aparelho. */
const chaveDaFoto = (p: PhotoAsset): string | undefined =>
    p.__s3Url ?? (p.uri.startsWith('http://') || p.uri.startsWith('https://') ? p.uri : undefined);

/**
 * Hook para gerenciar a finalização do serviço
 *
 * NOTA: Para iniciar serviço, use useStopActions.handleStartService ou handleGoToLocation
 * Este hook é focado exclusivamente em completar o serviço com detalhes
 *
 * FLUXO CORRIGIDO:
 * 1. Iniciar serviço (status IN_PROGRESS) - feito via useStartService
 * 2. Enviar detalhes de conclusão + completar serviço - feito via completeServiceWithDetails()
 *    (O backend já chama service.complete() internamente no completeWithDetails)
 */
// `serviceType` NAO tem default: um chamador futuro numa tela de servico ou
// coleta que esqueca o argumento validaria contra o bucket errado (o mesmo
// "nao especificado" -> permissivo que `companyRules.ts` documenta como pior
// caso). O unico chamador de hoje (SharedEtapaFinalizacao) sempre passa
// explicito — deixar obrigatorio nao custa nada e fecha essa porta.
export function useServiceCompletion(serviceType: ServiceFlowType) {
    const queryClient = useQueryClient();
    const {
        service,
        serviceId,
        rotaId,
        recipient,
        observation,
        checklist,
        finalizing,
        setFinalizing,
        setShowSuccess,
        resetState,
        photos,
        paymentAmount,
        paymentMethod,
        pickupEvidence,
        deliveryCode,
        bypassReasonCode,
        bypassReasonText,
        completionRequirements,
        hasFormGroups,
    } = useParada();
    const { showToast } = useToastService();
    const queueRouteAction = useQueueRouteAction();

    const { uploadPhotos, uploadSignature, signature } = useServiceUpload();

    const requirements = requirementsForServiceType(completionRequirements, serviceType);

    const completion = useMemo(
        () =>
            validateCompletion(requirements, {
                recipientTipo: recipient?.tipo,
                nome: recipient?.nome,
                documento: recipient?.numeroDocumento,
                hasSignature: !!signature,
                photoCount: photos?.length ?? 0,
                hasLinkedForm: hasFormGroups,
            }),
        [requirements, recipient?.tipo, recipient?.nome, recipient?.numeroDocumento, signature, photos?.length, hasFormGroups],
    );

    // Ref para rastrear se o componente está montado (evitar memory leaks)
    const isMountedRef = useRef(true);

    // Guard síncrono contra duplo-tap. O `finalizing` em state é assíncrono — entre
    // o primeiro clique e o React re-renderizar, um segundo clique passaria pelo check.
    // O ref bloqueia imediatamente.
    const finalizingRef = useRef(false);

    // Ref para rastrear o timeout de reset
    const resetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Cleanup ao desmontar
    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
            finalizingRef.current = false;
            // Limpar timeout pendente ao desmontar
            if (resetTimeoutRef.current) {
                clearTimeout(resetTimeoutRef.current);
                resetTimeoutRef.current = null;
            }
        };
    }, []);

    // Hook para enviar detalhes de conclusão. `onError` vazio de propósito: sem ele o
    // `useMutationService` abre o modal de erro com a mesma frase que o toast do catch de
    // `handleFinalizar` já mostra (a recusa do back aparecia duas vezes).
    const { completeServiceWithDetailsAsync, isLoading: isCompletingWithDetails } = useCompleteServiceWithDetails({
        onError: () => undefined,
    });

    // Reset defensivo: se o consumer (ex: SharedEtapaFinalizacao) monta com
    // `finalizing=true` no contexto MAS não há mutation em voo, é resíduo de
    // um fluxo anterior interrompido (navegou fora, erro engolido, race).
    // Sem isso, o botão "Finalizar" abre travado em "Finalizando...".
    useEffect(() => {
        if (finalizing && !isCompletingWithDetails) {
            setFinalizing(false);
        }
        // só na montagem — não queremos resetar durante um finalize em curso
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const invalidateQueries = useCallback(() => {
        // Invalidação cirúrgica em background — NÃO aguardamos o refetch (UI desbloqueia
        // na hora). Antes usava [KEY_SERVICES] + refetchType:'all', que refazia TODAS as
        // queries de serviço do app a cada conclusão. Agora mira só o que mudou: este
        // serviço, a lista da rota, a própria rota e o /map-data (que também carrega o
        // status das paradas — ver `routeStopChangedKeys`).
        for (const queryKey of routeStopChangedKeys(rotaId, serviceId)) {
            void queryClient.invalidateQueries({ queryKey });
        }
        // Ponto de conclusão: cobrança em dinheiro na entrega cria dívida (carteira) e
        // pagamento (cobranças) no mesmo gesto. `moneyChangedKeys()` NÃO mora dentro de
        // `routeStopChangedKeys` (ver comentário lá) — só é chamada aqui, na conclusão.
        for (const queryKey of moneyChangedKeys()) {
            void queryClient.invalidateQueries({ queryKey });
        }
    }, [queryClient, serviceId, rotaId]);

    // Finalizar serviço
    const handleFinalizar = useCallback(async () => {
        // Guard síncrono contra duplo-tap (ref atualiza imediatamente, antes do re-render).
        if (finalizingRef.current || finalizing) {
            return;
        }
        finalizingRef.current = true;
        // A hora do fato: o toque em "Finalizar", antes das subidas e da chamada que pode cair por timeout.
        const occurredAt = new Date().toISOString();

        try {
            // Validação inicial
            if (!serviceId) {
                showToast({ message: 'ID do serviço não encontrado.', type: 'error' });
                finalizingRef.current = false;
                return;
            }

            if (!completion.canProceed) {
                showToast({
                    // Caso oco (tudo oculto, sem formulario e sem evidencia): `missing`
                    // vem vazio de proposito — nao ha campo a citar — e a mensagem
                    // inteira vem pronta em `blockMessage`.
                    message: completion.blockMessage ?? `Preencha antes de finalizar: ${completion.missing.join(', ')}`,
                    type: 'error',
                });
                finalizingRef.current = false;
                return;
            }

            // Bloquear finalização enquanto houver uploads de foto em andamento.
            // Evita race entre o upload incremental em background e o uploadPhotos() batch
            // disparado abaixo, que poderia duplicar requisições ou completar o serviço
            // antes das URLs S3 estarem disponíveis no payload.
            // Indo para a fila (sem rede, ou ação da rota ainda esperando envio) não espera: a foto em subida vai do
            // aparelho pela fila, como as tiradas sem rede.
            const photosUploading = (photos as { __uploadStatus?: string }[]).some(
                p => p.__uploadStatus === 'uploading'
            );
            if (photosUploading && !vaiParaAFila(rotaId)) {
                showToast({ message: 'Aguarde o upload das fotos terminar antes de finalizar.', type: 'error' });
                finalizingRef.current = false;
                return;
            }

            // Sem rede o servidor não confere o código de entrega: a empresa decide se a forma basta.
            // Conferido aqui e de novo no enfileiramento (a rede pode cair no meio do envio).
            const deliveryGate = resolveCodeRequirement(service, 'DELIVERY');
            const bloqueioDoCodigo = () =>
                deliveryCode?.trim() ? offlineCodeBlock(deliveryGate, deliveryCode) : null;
            // Sem rede, ou com ação anterior desta rota ainda na fila: a conclusão vai atrás dela, pela fila.
            let diretoParaAFila = vaiParaAFila(rotaId);
            // Com rede, a conclusão só iria para a fila por causa de uma ação anterior desta rota, e o código digitado
            // não pode ir para a fila: pede o envio, espera a fila da rota e decide de novo. Vazia, segue online e o
            // servidor confere o código; ainda com item, avisa. Nunca vai por fora da fila (inverteria a ordem).
            if (rotaId && diretoParaAFila && !semInternet() && bloqueioDoCodigo()) {
                setFinalizing(true);
                await esperarFilaDaRota(rotaId);
                if (!isMountedRef.current) return;
                diretoParaAFila = vaiParaAFila(rotaId);
                if (diretoParaAFila && !semInternet()) {
                    showToast({ message: AINDA_ENVIANDO, type: 'error' });
                    setFinalizing(false);
                    finalizingRef.current = false;
                    return;
                }
            }
            if (diretoParaAFila && bloqueioDoCodigo()) {
                showToast({ message: bloqueioDoCodigo()!, type: 'error' });
                // A rede pode ter caído durante a espera pela fila, que já mostrava o carregando.
                setFinalizing(false);
                finalizingRef.current = false;
                return;
            }

            setFinalizing(true);

            // Upload de fotos e assinatura em PARALELO (são independentes). Ambos são
            // idempotentes: como o upload já acontece em background ao capturar a mídia,
            // aqui normalmente retornam de imediato as URLs já enviadas.
            // Sem rede não sobe nada: as que já subiram vão pela chave e o resto vai do aparelho para a fila.
            // Subida que cai por rede não segue "sem a foto": a conclusão vai para a fila com o arquivo do aparelho.
            let uploadCaiuPorRede = false;
            const [photoUrls, signatureUrl] = diretoParaAFila
                ? [
                    (photos as PhotoAsset[]).map(chaveDaFoto).filter((k): k is string => !!k),
                    signature && !isBase64(signature) ? signature : null,
                ]
                : await Promise.all([
                uploadPhotos().catch((photoError) => {
                    if (erroDeRede(photoError)) uploadCaiuPorRede = true;
                    console.error('[useServiceCompletion] Erro no upload de photos (continuando sem fotos):', photoError);
                    return [] as string[];
                }),
                signature
                    ? uploadSignature(signature).catch((sigError) => {
                        if (erroDeRede(sigError)) uploadCaiuPorRede = true;
                        console.error('[useServiceCompletion] Erro no upload de signature (continuando sem assinatura):', sigError);
                        return null;
                    })
                    : Promise.resolve<string | null>(null),
            ]);

            // TRANSFER sem sinal na origem: as fotos da coleta ficaram só no aparelho. Com rede agora, sobem aqui e
            // entram em `pickupCompletion.photoProof` depois das que já tinham subido. Se a subida cair por rede, a
            // conclusão inteira vai para a fila (que sobe as fotos do aparelho); outra falha interrompe, sem perder foto.
            const fotosLocaisDaColeta = pickupEvidence?.localPhotoUris ?? [];
            let chavesLocaisDaColeta: string[] = [];
            if (!diretoParaAFila && !uploadCaiuPorRede && fotosLocaisDaColeta.length > 0) {
                try {
                    chavesLocaisDaColeta = await uploadServicePhotoUris(fotosLocaisDaColeta, serviceId);
                } catch (pickupUploadError) {
                    if (!erroDeRede(pickupUploadError)) throw pickupUploadError;
                    uploadCaiuPorRede = true;
                }
            }

            // Verificar se ainda está montado após operações assíncronas
            if (!isMountedRef.current) {
                return;
            }

            // Preparar payload com tipo correto
            const payload: ServiceCompletionDetailsRequest = {};

            if (observation?.trim()) {
                payload.notes = observation.trim();
            }

            if (signatureUrl) {
                payload.customerSignature = signatureUrl;
            }

            if (recipient?.nome?.trim()) {
                payload.receivedBy = recipient.nome.trim();
            }

            if (recipient?.numeroDocumento?.trim()) {
                payload.receivedByDocumentType = recipient.tipoDocumento;
                payload.receivedByDocument = recipient.numeroDocumento.trim();
            }

            // Gateia nos DOIS campos: `draftToRecipient` le JSON que outro cliente/versao
            // pode ter escrito com `relationCode` sem `relationLabel` (ex.: draft antigo,
            // JSON.stringify derruba `undefined` no meio do caminho). Code sem rotulo e
            // dado incompleto — melhor nao gravar a relacao do que gravar um code que o
            // comprovante nao consegue imprimir.
            if (recipient?.relationCode && recipient?.relationLabel) {
                payload.receivedByRelationCode = recipient.relationCode;
                // O rotulo vai congelado: a empresa pode renomear a opcao depois, e o
                // comprovante ja emitido nao pode mudar por causa disso.
                payload.receivedByRelationLabel = recipient.relationLabel;
            }

            if (photoUrls.length > 0) {
                payload.photoProof = photoUrls.length === 1 ? photoUrls[0] : photoUrls.join(',');
            }

            // Adicionar valor de pagamento se o serviço requer cobrança.
            // Input visual é uma máscara em centavos (digitar 12345 → "R$ 123,45"),
            // então parseBRLToCents extrai os dígitos diretamente sem ambiguidade.
            if (service?.requiresPayment && paymentAmount) {
                const cents = parseBRLToCents(paymentAmount);
                if (cents !== null && cents > 0) {
                    payload.receivedValue = cents;
                }
            }

            // Adicionar método de pagamento se selecionado
            if (service?.requiresPayment && paymentMethod) {
                payload.paymentMethod = paymentMethod;
            }

            // Captura a referência de GPS de onde o serviço foi finalizado (best-effort).
            const finishCoords = await getCurrentCoords();
            if (finishCoords) {
                payload.latitude = finishCoords.latitude;
                payload.longitude = finishCoords.longitude;
                payload.accuracy = finishCoords.accuracy;
            }

            // Código de confirmação de entrega (T3): envia o código informado OU,
            // quando o código foi dispensado (bypass), o motivo escolhido.
            if (deliveryCode?.trim()) {
                payload.deliveryCode = deliveryCode.trim();
            } else if (bypassReasonCode?.trim()) {
                payload.reasonCode = bypassReasonCode.trim();
                if (bypassReasonText?.trim()) {
                    payload.reasonText = bypassReasonText.trim();
                }
            }

            // TRANSFER: anexa a evidência da COLETA na origem (perna 1), capturada antes.
            if (pickupEvidence) {
                const fotosDaColeta = [...pickupEvidence.photoUrls, ...chavesLocaisDaColeta];
                payload.pickupCompletion = {
                    customerSignature: pickupEvidence.signatureUrl,
                    receivedBy: pickupEvidence.receivedBy,
                    photoProof: fotosDaColeta.length > 0
                        ? fotosDaColeta.join(',')
                        : undefined,
                    notes: pickupEvidence.notes,
                };

                if (pickupEvidence.receivedByDocument) {
                    payload.pickupCompletion.receivedByDocumentType = pickupEvidence.receivedByDocumentType;
                    payload.pickupCompletion.receivedByDocument = pickupEvidence.receivedByDocument;
                }

                // Mesmo gate code+label do bloco principal, acima.
                if (pickupEvidence.receivedByRelationCode && pickupEvidence.receivedByRelationLabel) {
                    payload.pickupCompletion.receivedByRelationCode = pickupEvidence.receivedByRelationCode;
                    // Mesmo congelamento do rotulo, aplicado a perna de coleta.
                    payload.pickupCompletion.receivedByRelationLabel = pickupEvidence.receivedByRelationLabel;
                }
            }

            console.log('[useServiceCompletion] Payload a ser enviado:', JSON.stringify(payload, null, 2));

            // O backend conclui de forma atômica a partir de qualquer estado pré-terminal
            // (PENDING/ASSIGNED/IN_PROGRESS/IN_ATTENDANCE): a passagem pelo "atendimento" é
            // implícita e ele seta startDate se faltar. Por isso NÃO precisamos mais
            // pré-iniciar o atendimento nem ficar fazendo polling de propagação de status
            // antes de finalizar — economiza 1 request + até 600ms de espera fixa.

            // Sem rede, ou a conclusão caiu por rede: vai para a fila com o mesmo corpo e a tela segue como em
            // sucesso. Fotos e assinaturas que ainda estão só no aparelho vão como arquivo (`localFiles`), na
            // ordem; nenhuma se perde. A fila sobe e troca pelas chaves antes de enviar.
            const enfileirar = async () => {
                const bloqueio = bloqueioDoCodigo();
                if (bloqueio) throw new Error(bloqueio);
                const queued: ServiceCompletionDetailsRequest = { ...payload };
                const localFiles: { field: RouteActionFileField; uris: string[] }[] = [];

                const assets = photos as PhotoAsset[];
                const keys = assets.map(chaveDaFoto).filter((k): k is string => !!k);
                const locais = assets.filter((p) => !chaveDaFoto(p)).map((p) => p.__localUri ?? p.uri);
                if (keys.length > 0) queued.photoProof = keys.join(',');
                else delete queued.photoProof;
                if (locais.length > 0) localFiles.push({ field: 'photoProof', uris: locais });

                if (!signatureUrl && isBase64(signature)) {
                    delete queued.customerSignature;
                    const arquivo = await base64ToTempFile(signature, `signature-offline-${serviceId}-${Date.now()}.png`);
                    localFiles.push({ field: 'customerSignature', uris: [arquivo] });
                }

                if (queued.pickupCompletion && pickupEvidence) {
                    const pickup = { ...queued.pickupCompletion };
                    // As que já subiram nesta chamada estão em photoProof: não vão de novo como arquivo.
                    if (pickupEvidence.localPhotoUris?.length && chavesLocaisDaColeta.length === 0) {
                        localFiles.push({ field: 'pickupCompletion.photoProof', uris: pickupEvidence.localPhotoUris });
                    }
                    if (isBase64(pickup.customerSignature)) {
                        const arquivo = await base64ToTempFile(
                            pickup.customerSignature,
                            `signature-pickup-offline-${serviceId}-${Date.now()}.png`,
                        );
                        delete pickup.customerSignature;
                        localFiles.push({ field: 'pickupCompletion.customerSignature', uris: [arquivo] });
                    }
                    queued.pickupCompletion = pickup;
                }

                await queueRouteAction({
                    kind: 'SERVICE_COMPLETION',
                    routingId: rotaId,
                    serviceId,
                    payload: { ...queued } as Record<string, unknown>,
                    ...(localFiles.length > 0 ? { localFiles } : {}),
                    occurredAt,
                });
            };

            // O completeWithDetails já chama service.complete() internamente no backend.
            // Usar versão async para poder aguardar e capturar erros corretamente.
            let enfileirada = diretoParaAFila || uploadCaiuPorRede;
            if (enfileirada) {
                await enfileirar();
            } else {
                try {
                    await completeServiceWithDetailsAsync({
                        id: serviceId,
                        details: payload,
                    });
                } catch (apiError) {
                    if (!erroDeRede(apiError)) {
                        console.error('[useServiceCompletion] Erro na API completeWithDetails:', apiError);
                        throw apiError; // Re-throw para ser capturado pelo catch externo
                    }
                    await enfileirar();
                    enfileirada = true;
                }
            }

            // Verificar se ainda está montado após completar
            if (!isMountedRef.current) {
                return;
            }

            // Sucesso - invalida em background (não bloqueia o feedback de sucesso). Na fila, a projeção
            // local já mostra a parada concluída e o envio invalida quando o servidor responder.
            if (!enfileirada) invalidateQueries();

            if (isMountedRef.current) {
                setFinalizing(false);
                setShowSuccess(true);

                // Reset state para evitar estado sujo ao voltar
                // Usar ref para poder cancelar se componente desmontar
                resetTimeoutRef.current = setTimeout(() => {
                    if (isMountedRef.current) {
                        resetState();
                    }
                    resetTimeoutRef.current = null;
                }, 100);
            }
        } catch (e) {
            console.error('[useServiceCompletion] Erro ao finalizar:', e);

            if (isMountedRef.current) {
                // O interceptor rejeita `{ error: { message } }`, não um `Error`: ler só `e.message`
                // escondia a recusa do back (ex.: 400 SERVICE_REQUIRES_PAYMENT_DETAILS, F3).
                const errorMessage = mensagemDaApi(e, 'Ocorreu um erro ao finalizar.');
                showToast({ message: errorMessage, type: 'error' });
                setFinalizing(false);
            }
        } finally {
            finalizingRef.current = false;
        }
    }, [
        serviceId,
        completion,
        finalizing,
        setFinalizing,
        uploadPhotos,
        signature,
        uploadSignature,
        observation,
        recipient,
        service,
        completeServiceWithDetailsAsync,
        invalidateQueries,
        setShowSuccess,
        resetState,
        photos,
        paymentAmount,
        paymentMethod,
        pickupEvidence,
        deliveryCode,
        bypassReasonCode,
        bypassReasonText,
        queueRouteAction,
        rotaId,
        showToast,
    ]);

    // Verificar se pode finalizar - mesma regra de `completion`, dono unico da pergunta
    const canFinalize = completion.canProceed;

    return {
        // Ações
        handleFinalizar,

        // Estados
        isCompleting: isCompletingWithDetails || finalizing,
        canFinalize,
        // Rotulos do que falta, na ordem da tela — a tela usa isto no rodape em vez
        // de uma string fixa que pode citar campo que a config nem exige mais.
        missing: completion.missing,
        // Mensagem pronta do caso oco (tudo oculto, sem formulario, sem evidencia).
        // Quando vem preenchida, `missing` esta vazio: a tela mostra esta no lugar.
        blockMessage: completion.blockMessage,

        // Checklist
        checklist,

        // Utilitários
        invalidateQueries,
    };
}