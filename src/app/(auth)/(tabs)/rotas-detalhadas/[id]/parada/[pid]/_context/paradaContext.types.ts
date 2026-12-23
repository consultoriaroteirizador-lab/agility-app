import type * as ImagePicker from 'expo-image-picker';

import type { AddressResponse } from '@/domain/agility/address/dto';
import type { CompletionRequirements } from '@/domain/agility/company/completionRequirements';
import type { RecipientRelations } from '@/domain/agility/company/recipientRelations';
import type { FormGroupResponse } from '@/domain/agility/form-group/dto/form-group.response';
import type { ServiceResponse } from '@/domain/agility/service/dto';
import type { PaymentMethodType } from '@/domain/agility/service/dto/types';
import type { useFindOneService } from '@/domain/agility/service/useCase';

import type { LineCheckData, LinesState } from '../_utils/lineCheckState';

// Tipos
// Era uma uniao fixa ('cliente' | 'porteiro' | ...); com as opcoes vindo da
// config da empresa (spec 2026-08-24, `recipientRelations`), o valor gravado
// aqui e o `code` da opcao escolhida em minusculo — um catalogo aberto, nao
// mais os 5 literais de fabrica.
export type RecipientType = string;

export interface RecipientData {
  tipo: RecipientType | null;
  nome: string;
  tipoDocumento: string;
  numeroDocumento: string;
  /** Codigo da relacao (opcoes da empresa, spec 2026-08-24) — imutavel apos criado. */
  relationCode?: string;
  /** Rotulo congelado no momento da escolha — nao muda se a empresa renomear a opcao depois. */
  relationLabel?: string;
}

export interface ChecklistState {
  documento: boolean;
  foto: boolean;
  signature: boolean;
}

/**
 * Snapshot da evidência da COLETA na origem (perna 1 do TRANSFER). Capturado ao
 * avançar para a entrega e enviado como `pickupCompletion` na finalização.
 */
export interface PickupEvidence {
  receivedBy?: string;
  /** Tipo/numero do documento de quem entregou na origem — mesmos campos da entrega. */
  receivedByDocumentType?: string;
  receivedByDocument?: string;
  /** Relacao de quem entregou na origem (opcoes da empresa, spec 2026-08-24). */
  receivedByRelationCode?: string;
  receivedByRelationLabel?: string;
  signatureUrl?: string;
  photoUrls: string[];
  /**
   * Fotos da coleta que ainda não subiram (sem rede): a URI no aparelho, na ordem. Vão como arquivo na conclusão
   * enfileirada (`pickupCompletion.photoProof`). Não entram no rascunho.
   */
  localPhotoUris?: string[];
  notes?: string;
}

export interface FormState {
  formGroups: FormGroupResponse[];
  formAnswersMap: Record<string, string | string[]>;
  formCompleted: boolean;
  loading: boolean;
}

export interface ParadaContextValue {
  // Dados do serviço
  service: ReturnType<typeof useFindOneService>['service'];
  effectiveAddress: AddressResponse | null;
  isLoading: boolean;
  serviceError: boolean;

  // IDs
  rotaId: string;
  serviceId: string;

  // Pedidos da MESMA PARADA que o serviço corrente (Camada 2/3) — mesma lista
  // que alimenta `isParadaAtendida`, abaixo. Exposta para quem precisa saber
  // se a PORTA ainda tem outra nota por trabalhar (Task 5, `useDestinoAposNota`)
  // sem re-derivar `resolvePedidosDaParada` por conta própria.
  pedidosDaParada: ServiceResponse[];

  // Estado da etapa atual
  etapa: number;
  setEtapa: (etapa: number) => void;
  goToNextStep: () => void;
  goToPreviousStep: () => void;

  // Flags de estado
  arrived: boolean;
  setArrived: (value: boolean) => void;
  delivered: boolean;
  setDelivered: (value: boolean) => void;

  // Dados do recipient
  recipient: RecipientData;
  updateRecipient: (data: Partial<RecipientData>) => void;
  resetRecipient: () => void;

  // Mídia
  photos: ImagePicker.ImagePickerAsset[];
  signature: string | null;
  addFoto: (foto: ImagePicker.ImagePickerAsset) => void;
  removeFoto: (index: number) => void;
  setPhotos: React.Dispatch<React.SetStateAction<ImagePicker.ImagePickerAsset[]>>;
  setSignature: (data: string | null) => void;

  // Estados de modais de mídia
  showSignature: boolean;
  setShowSignature: (value: boolean) => void;

  // Checklist
  checklist: ChecklistState;
  updateChecklist: (key: keyof ChecklistState, value: boolean) => void;

  // Observação
  observation: string;
  setObservation: (text: string) => void;

  // Navegação modal
  showNavigation: boolean;
  setShowNavigation: (value: boolean) => void;

  // Estado de sucesso
  showSuccess: boolean;
  setShowSuccess: (value: boolean) => void;

  // Estado de finalização
  finalizing: boolean;
  setFinalizing: (value: boolean) => void;

  // Upload progress
  uploadProgress: Map<number, { loaded: number; total: number; percentage: number }>;
  setUploadProgress: (progress: Map<number, { loaded: number; total: number; percentage: number }> | ((prev: Map<number, { loaded: number; total: number; percentage: number }>) => Map<number, { loaded: number; total: number; percentage: number }>)) => void;

  // Linhas da parada (itens do pedido ou equipamentos do SERVICE) e a conferência delas
  linesState: LinesState;
  fetchLines: () => Promise<void>;
  checkLine: (lineId: string, data: LineCheckData) => Promise<boolean>;
  checkCompleted: boolean;
  completeCheck: () => void;

  // Coleta de retorno (parada com entrega + devolução no mesmo stop).
  // `hasReturn` vem do backend (flag explícito) ou é inferido de materiais direction=PICKUP.
  hasReturn: boolean;
  returnCheckCompleted: boolean;
  completeReturnCheck: () => void;

  // TRANSFER: wizard de 2 pernas (coleta na origem A → entrega no destino B).
  isTransfer: boolean;
  transferLeg: 'pickup' | 'delivery';
  setTransferLeg: (leg: 'pickup' | 'delivery') => void;
  pickupDone: boolean;
  pickupEvidence: PickupEvidence | null;
  commitPickupLeg: () => void;

  // Gating de início de parada (regras configuráveis da empresa).
  // `canStartService` = pode iniciar a parada agora; `startBlockReason` = motivo do
  // bloqueio (null quando liberado), usado no toast ao tentar iniciar bloqueado.
  canStartService: boolean;
  startBlockReason: string | null;
  /** Exigencias de finalizacao da empresa, ja resolvidas (spec 2026-08-23). */
  completionRequirements: CompletionRequirements;
  /** Opcoes de relacao de quem recebeu/entregou/acompanhou, ja resolvidas (spec 2026-08-24). */
  recipientRelations: RecipientRelations;

  // Utilitários
  isServiceStarted: boolean;
  /**
   * A PORTA (não este serviço) já tem alguma nota em atendimento ou além, **E**
   * o grupo é elegível para o gate por porta (todas as notas DELIVERY —
   * `resolveParadaAtendidaElegivel`). Um grupo NÃO elegível (com PICKUP/
   * TRANSFER/SERVICE) sempre devolve `false` aqui, mesmo com uma nota irmã em
   * atendimento — cada nota volta a depender só de `isServiceStarted`, que é o
   * comportamento de hoje. Exposto separadamente de `isServiceStarted` (ver
   * comentário na declaração, mais abaixo no Provider) — só quem precisa da
   * pergunta por PARADA a usa (hoje: `entrega/index.tsx`, para não reabrir
   * `EtapaInicial` na nota 2..N de uma porta elegível já atendida).
   */
  isParadaAtendida: boolean;
  resetState: () => void;

  // Pagamento (cobrança na entrega)
  showPaymentModal: boolean;
  setShowPaymentModal: (value: boolean) => void;
  paymentAmount: string;
  setPaymentAmount: (value: string) => void;
  paymentMethod: PaymentMethodType | null;
  setPaymentMethod: (value: PaymentMethodType | null) => void;

  // Código de confirmação de entrega (T3) — informado pelo cliente ao motorista.
  deliveryCode: string;
  setDeliveryCode: (value: string) => void;
  bypassReasonCode: string | null;
  setBypassReasonCode: (value: string | null) => void;
  bypassReasonText: string;
  setBypassReasonText: (value: string) => void;

  // Código de confirmação de retirada (T4) — informado pelo cliente ao motorista.
  // Estado separado do de entrega (deliveryCode/bypassReasonCode acima) para não
  // clobberar um checkpoint com o outro (ex.: TRANSFER passa pelos dois).
  pickupCode: string;
  setPickupCode: (value: string) => void;
  pickupBypassReasonCode: string | null;
  setPickupBypassReasonCode: (value: string | null) => void;
  pickupBypassReasonText: string;
  setPickupBypassReasonText: (value: string) => void;

  // Formulário dinâmico
  formGroups: FormGroupResponse[];
  formAnswersMap: Record<string, string | string[]>;
  formCompleted: boolean;
  hasFormGroups: boolean;
  formLoading: boolean;
  fetchFormGroups: () => Promise<void>;
  setFormAnswer: (questionId: string, value: string | string[]) => void;
  submitFormAnswers: () => Promise<void>;
}
