/**
 * Regras puras da conclusão de um serviço pelo app do motorista: como a evidência coletada na parada vira o corpo
 * de `POST /services/:id/complete-with-details`, e como as fotos se dividem entre as que já subiram (vão pela chave)
 * e as que ainda estão só no aparelho (vão como arquivo pela fila). Sem React e sem I/O: o hook
 * `useServiceCompletion` sobe as fotos, pega o GPS e chama a API; aqui só se monta o que ele envia.
 */
import { parseBRLToCents } from '@/utils/parseCurrency';

import type { ServiceCompletionDetailsRequest } from './dto/request/service-completion-details.request';
import type { PaymentMethodType } from './dto/types';

/** Foto da evidência como o app a guarda: `uri` (no aparelho ou remota) e, depois de subir, a chave em `__s3Url`. */
export interface FotoDaEvidencia {
    uri: string;
    __s3Url?: string;
    __localUri?: string;
}

/** Assinatura ainda em base64 (não subiu). */
export const isBase64 = (value: string | null | undefined): value is string => !!value && value.startsWith('data:');

/** A chave da foto que já subiu; `undefined` para a que ainda está só no aparelho. */
export const chaveDaFoto = (p: FotoDaEvidencia): string | undefined =>
    p.__s3Url ?? (p.uri.startsWith('http://') || p.uri.startsWith('https://') ? p.uri : undefined);

/**
 * Divide as fotos para a conclusão enfileirada: as que já subiram vão pela chave (`photoProof`); as que estão só no
 * aparelho vão como arquivo (`localFiles`), na ordem, pela URI local.
 */
export function separarFotosParaFila(fotos: FotoDaEvidencia[]): { chaves: string[]; locais: string[] } {
    const chaves = fotos.map(chaveDaFoto).filter((k): k is string => !!k);
    const locais = fotos.filter((p) => !chaveDaFoto(p)).map((p) => p.__localUri ?? p.uri);
    return { chaves, locais };
}

/** Recebedor como o contexto da parada o guarda (só os campos que vão no corpo). */
export interface RecebedorDaConclusao {
    nome?: string;
    tipoDocumento?: string;
    numeroDocumento?: string;
    relationCode?: string;
    relationLabel?: string;
}

/** Evidência da COLETA na origem (perna 1 do TRANSFER), capturada antes de seguir para a entrega. */
export interface EvidenciaDaColeta {
    receivedBy?: string;
    receivedByDocumentType?: string;
    receivedByDocument?: string;
    receivedByRelationCode?: string;
    receivedByRelationLabel?: string;
    signatureUrl?: string;
    photoUrls: string[];
    notes?: string;
}

export interface DadosDaConclusao {
    observation?: string | null;
    /** URL/chave da assinatura que subiu; `null` sem assinatura ou com a subida falha. */
    signatureUrl: string | null;
    recipient?: RecebedorDaConclusao | null;
    /** Chaves das fotos que subiram. */
    photoUrls: string[];
    requiresPayment?: boolean | null;
    /** Valor digitado na máscara de moeda ("R$ 123,45"). */
    paymentAmount?: string | null;
    paymentMethod?: PaymentMethodType | null;
    /** GPS de onde o serviço foi finalizado (best-effort): sem posição, `undefined`. */
    coords?: { latitude: number; longitude: number; accuracy?: number } | null;
    deliveryCode?: string | null;
    bypassReasonCode?: string | null;
    bypassReasonText?: string | null;
    pickupEvidence?: EvidenciaDaColeta | null;
    /** Chaves das fotos da coleta que estavam só no aparelho e subiram agora (vão depois de `photoUrls` da coleta). */
    chavesLocaisDaColeta: string[];
}

/** Monta o corpo da conclusão a partir da evidência da parada. A ordem das chaves é a do envio de sempre. */
export function montarPayloadDeConclusao(d: DadosDaConclusao): ServiceCompletionDetailsRequest {
    const { observation, signatureUrl, recipient, photoUrls, paymentAmount, paymentMethod, pickupEvidence } = d;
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
    if (d.requiresPayment && paymentAmount) {
        const cents = parseBRLToCents(paymentAmount);
        if (cents !== null && cents > 0) {
            payload.receivedValue = cents;
        }
    }

    // Adicionar método de pagamento se selecionado
    if (d.requiresPayment && paymentMethod) {
        payload.paymentMethod = paymentMethod;
    }

    // Referência de GPS de onde o serviço foi finalizado (best-effort).
    if (d.coords) {
        payload.latitude = d.coords.latitude;
        payload.longitude = d.coords.longitude;
        payload.accuracy = d.coords.accuracy;
    }

    // Código de confirmação de entrega (T3): envia o código informado OU,
    // quando o código foi dispensado (bypass), o motivo escolhido.
    if (d.deliveryCode?.trim()) {
        payload.deliveryCode = d.deliveryCode.trim();
    } else if (d.bypassReasonCode?.trim()) {
        payload.reasonCode = d.bypassReasonCode.trim();
        if (d.bypassReasonText?.trim()) {
            payload.reasonText = d.bypassReasonText.trim();
        }
    }

    // TRANSFER: anexa a evidência da COLETA na origem (perna 1), capturada antes.
    if (pickupEvidence) {
        const fotosDaColeta = [...pickupEvidence.photoUrls, ...d.chavesLocaisDaColeta];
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

    return payload;
}
