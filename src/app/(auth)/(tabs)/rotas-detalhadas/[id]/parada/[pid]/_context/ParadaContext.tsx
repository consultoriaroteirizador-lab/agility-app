import {
  createContext,
  useContext,
  useState,
  useCallback,
  useMemo,
  ReactNode,
  useEffect,
  useRef,
} from 'react';

import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import * as ImagePicker from 'expo-image-picker';

import { erroDeRede, erroTransitorio } from '@/api/apiErrorMessage';
import { ServiceFlowTheme } from '@/components';
import type { AddressResponse } from '@/domain/agility/address/dto';
import { useFindOneAddress } from '@/domain/agility/address/useCase';
import type { CompletionRequirements } from '@/domain/agility/company/completionRequirements';
import type { RecipientRelations } from '@/domain/agility/company/recipientRelations';
import { useGetMe } from '@/domain/agility/driver/useCase';
import type { FormGroupResponse } from '@/domain/agility/form-group/dto/form-group.response';
import { formGroupService } from '@/domain/agility/form-group/formGroupService';
import { FormEntityType } from '@/domain/agility/form-group-answer/dto/create-form-group-answer.request';
import { useCreateFormGroupAnswer } from '@/domain/agility/form-group-answer/useCase/useCreateFormGroupAnswer';
import type { ServiceDraftData, ServiceResponse } from '@/domain/agility/service/dto';
import type { ServiceLine } from '@/domain/agility/service/dto/response/service-line.response';
import { PaymentMethodType, ServiceStatus, ServiceType } from '@/domain/agility/service/dto/types';
import { hasPickupLines, lineRoute, serviceLines } from '@/domain/agility/service/serviceLines';
import { serviceService } from '@/domain/agility/service/serviceService';
import { uploadMultipleServicePhotos, uploadBase64Signature } from '@/domain/agility/service/serviceUploadUtils';
import {
  useFindOneService,
  useFindServicesByRoutingId,
  useCheckLine,
  useGetServiceDraft,
  useSaveServiceDraft,
} from '@/domain/agility/service/useCase';
import { KEY_FORM_GROUPS } from '@/domain/queryKeys';
import { runOrQueue, semInternet, uriNoAparelho, vaiParaAFila } from '@/services/offline/runOrQueue';
import { useQueueRouteAction } from '@/services/offline/useQueueRouteAction';
import {
  clearParadaDraft,
  loadParadaDraft,
  saveParadaDraft,
  type ParadaDraft,
} from '@/services/storage/paradaDraftStorage';
import { useToastService } from '@/services/Toast/useToast';
import { parseBRLToCents } from '@/utils/parseCurrency';

import { resolveParadaAtendidaElegivel, resolvePedidosDaParada } from '../../../_utils';
import { useStopStatus } from '../_hooks/useStopStatus';
import { resolveCompanyRules } from '../_utils/companyRules';
import { deliveredFromDraftEtapa, descartarRascunhoDeOutraTentativa, etapaRestauradaDoRascunho, formAnsweredOnServer, serviceProntoParaHidratar } from '../_utils/draftResume';
import { linesStateOf, runLineCheck, type LineCheckData, type LinesState } from '../_utils/lineCheckState';
import {
  draftHasAnyValue,
  draftToPickupEvidence,
  draftToRecipient,
  pickupEvidenceToDraft,
  recipientToDraft,
} from '../_utils/paradaDraftMapping';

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

interface ParadaContextValue {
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

const ParadaContext = createContext<ParadaContextValue | null>(null);

const RECIPIENT_INITIAL: RecipientData = {
  tipo: null,
  nome: '',
  tipoDocumento: 'RG',
  numeroDocumento: '',
};

const CHECKLIST_INITIAL: ChecklistState = {
  documento: false,
  foto: false,
  signature: false,
};

interface ParadaProviderProps {
  children: ReactNode;
  serviceId: string;
  rotaId: string;
}

/**
 * Busca pelo cache do React Query sem nunca travar: `networkMode: 'always'` faz o `fetchQuery` tentar a
 * request mesmo com o `onlineManager` offline (por padrão ele pausaria e a promessa nunca resolveria).
 * `staleTime: 0`: online sempre busca (o cache de 5 min do client serviria linhas já conferidas como
 * pendentes). Se a request falha por rede, o próprio `queryFn` devolve o que já está no cache: a query fica
 * em sucesso. Falhar fora dele deixaria a query em erro, e o persister (que só grava sucesso) tiraria as
 * linhas e os formulários do aparelho na primeira parada aberta sem rede. Sem cache, repassa o erro.
 */
async function fetchComCache<T>(client: QueryClient, queryKey: readonly unknown[], queryFn: () => Promise<T>): Promise<T> {
  const buscarOuUsarCache = async (): Promise<T> => {
    try {
      return await queryFn();
    } catch (error) {
      if (erroDeRede(error) || erroTransitorio(error)) {
        const emCache = client.getQueryData<T>(queryKey);
        if (emCache !== undefined) return emCache;
      }
      throw error;
    }
  };
  return client.fetchQuery({ queryKey, queryFn: buscarOuUsarCache, networkMode: 'always', retry: false, staleTime: 0 });
}

export function ParadaProvider({ children, serviceId, rotaId }: ParadaProviderProps) {
  const queryClient = useQueryClient();
  // Buscar dados do serviço
  const { service, isLoading, isError, isRefetching: isServiceRefetching } = useFindOneService(serviceId);

  // TRANSFER: serviço ponto-a-ponto (origem A → destino B). O wizard tem 2 pernas.
  const isTransfer = service?.serviceType === ServiceType.TRANSFER;
  // Perna atual do TRANSFER: 'pickup' (coleta na origem) → 'delivery' (entrega no destino).
  const [transferLeg, setTransferLeg] = useState<'pickup' | 'delivery'>('pickup');
  // Coleta na origem concluída (evidência capturada). Persistido no draft.
  const [pickupDone, setPickupDone] = useState(false);
  // Snapshot da evidência da coleta na origem (perna 1) — guardado ao avançar para a
  // entrega, pois recipient/photos/signature são reaproveitados na perna 2.
  const [pickupEvidence, setPickupEvidence] = useState<PickupEvidence | null>(null);

  // Fallback de endereço (quando backend não retorna embedded)
  const embeddedAddress = service?.address ?? null;
  const shouldFetchAddress = !embeddedAddress && !!service?.addressId;
  const { address: fetchedAddress } = useFindOneAddress(
    shouldFetchAddress ? service?.addressId || null : null
  );
  // Endereço efetivo é leg-aware no TRANSFER: origem na perna de coleta, destino na
  // perna de entrega. Nos demais tipos, é o endereço único do serviço.
  const effectiveAddress = isTransfer
    ? ((transferLeg === 'pickup' ? service?.pickupAddress : service?.deliveryAddress) ?? null)
    : (embeddedAddress ?? fetchedAddress ?? null);

  // ── Gating de início de parada (regras configuráveis por empresa) ─────────
  // Backend é a fonte de verdade; aqui apenas desabilitamos os botões e
  // mostramos um toast antecipando a rejeição (UX). Lê os flags de `me`.
  // `useGetMe` (GET /drivers/me) resolve o motorista logado seja ele funcionário
  // ou terceirizado — o antigo useGetProfile (/collaborators/profile) 404ava para
  // terceirizado e apagava a regra operacional para ele.
  const { me } = useGetMe();
  // Opt-out: mesma semântica do backend. Perfil ainda não carregado (rede ruim,
  // primeiro render) NÃO pode desligar a regra — na dúvida, ela vale.
  // `useMemo` (não só o objeto em si): sem isso `rules` — e `completionRequirements`
  // dentro dele — ganham identidade nova A CADA RENDER, e todo `useMemo` rio abaixo
  // que lista `requirements`/`completionRequirements` nas deps (SharedEtapaDados,
  // useServiceCompletion, TransferEtapaFinalizarColeta) nunca bate o cache — a
  // memoização inteira fica decorativa.
  const rules = useMemo(() => resolveCompanyRules(me?.companyFeatures), [me?.companyFeatures]);
  const { services: routeServices } = useFindServicesByRoutingId(service?.routingId || rotaId || '');
  const stopGate = useStopStatus({
    service: service ?? null,
    allServices: routeServices,
    currentServiceId: serviceId,
    enforceSingleActiveStop: rules.enforceSingleActiveStop,
    enforceStopOrder: rules.enforceStopOrder,
  });
  const canStartService = stopGate.canStartService;
  const startBlockReason = stopGate.startBlockReason;

  // Pedidos da MESMA PARADA que o serviço corrente — MESMA função
  // (`resolvePedidosDaParada`) que a tela do índice de notas usa, para as duas
  // concordarem sobre o que é "uma parada" (mesmo motivo do `stopGate` acima,
  // que já agrupa por vizinhança para o gate de "uma por vez"/ordem).
  const pedidosDaParada = useMemo(
    () => resolvePedidosDaParada(routeServices, serviceId),
    [routeServices, serviceId],
  );

  // A PARADA está atendida quando QUALQUER nota dela chegou (IN_ATTENDANCE) ou
  // passou disso (Camada 3, §3 da spec: chegada é da PORTA, não de cada nota)
  // **E** o grupo é ELEGÍVEL para esse gate (`resolveParadaAtendidaElegivel`,
  // que por baixo já filtra por `resolveTemEtapaPropriaAntesDoAtendimento` —
  // todas as notas DELIVERY).
  //
  // O filtro de elegibilidade (revisão 3) é obrigatório: sem ele, um grupo
  // misto (DELIVERY+SERVICE, mesmo sentido `D` em `stopKeyOf`) vazava a
  // chegada por PORTA para uma nota que ainda não tinha entrado em atendimento
  // de verdade — a nota SERVICE entra em atendimento pelo próprio pré-passo de
  // equipamento, `isParadaAtendida` virava `true`, e a nota DELIVERY do MESMO
  // grupo pulava `EtapaInicial` (`entrega/index.tsx`) sem NUNCA disparar seu
  // próprio `start-attendance` — o índice também já recusa esse grupo
  // (`mostraBlocoDeChegada`/`handleOpenNota` em `parada/[pid]/index.tsx` usam
  // o MESMO `resolveTemEtapaPropriaAntesDoAtendimento`), então a nota fazia
  // toda a conferência com o backend ainda em PENDING. Índice e fluxo têm que
  // concordar sobre elegibilidade usando o MESMO predicado — se um recuar e o
  // outro não, a nota atravessa a etapa 1 sem chegada real.
  //
  // EXPOSTO AO LADO de `isServiceStarted` (abaixo), NÃO no lugar dele — revisão
  // do Task 2 (findings 1 e 3): redefinir `isServiceStarted` globalmente para
  // este valor vazou a semântica de "porta" para consumidores que perguntam
  // sobre o SERVIÇO, não a parada:
  //   - com a rota vazia/offline (cold start, deep link, `routingId` zerado por
  //     CANCEL_ORDER/RETURN_TO_POOL), `pedidosDaParada` cai para `[]` e
  //     `isParadaAtendida` mentia `false` mesmo com o serviço já IN_ATTENDANCE
  //     — reabria `EtapaInicial` até numa parada de 1 nota;
  //   - `service/index.tsx` usa `isServiceStarted` para o pré-check de
  //     equipamento (`!isServiceStarted && needsMaterialCheck`), que é "antes
  //     do motorista iniciar ESTE serviço", não "antes da porta ser atendida"
  //     — com o valor da parada (sem o filtro de elegibilidade), notas 2..N de
  //     um grupo D (DELIVERY+SERVICE) pulariam a conferência de equipamento.
  // Só `entrega/index.tsx` (o único lugar onde a chegada por PORTA faz
  // sentido) combina `isServiceStarted` com `isParadaAtendida` — ver
  // comentário lá.
  const isParadaAtendida = resolveParadaAtendidaElegivel(pedidosDaParada);

  // Check de linha na rota da família (fase 3C): a falha volta pelo checkLineAsync e vira toast
  const { checkLineAsync } = useCheckLine();
  const { showToast } = useToastService();
  const queueRouteAction = useQueueRouteAction();

  // Hook para criar form group answers
  const createFormGroupAnswerMutation = useCreateFormGroupAnswer();

  // Estado da etapa
  const [etapa, setEtapa] = useState(1);
  const [delivered, setDelivered] = useState(false);

  // `arrived` é derivado do status do backend — nunca fonte de verdade local.
  // O botão "Estou aqui" chama /services/:id/start-attendance, que move o serviço
  // para IN_ATTENDANCE; o refetch propaga aqui e `arrived` vira true. O fluxo de
  // etapas (confirmação, recebedor, finalização) só abre quando EM ATENDIMENTO —
  // IN_PROGRESS é apenas "a caminho" e não deve abrir o fluxo.
  const isServiceStartedRaw = !!(service && (service.status === ServiceStatus.IN_ATTENDANCE || service.isInAttendance === true));
  const arrived = isServiceStartedRaw;
  const setArrived = useCallback((_value: boolean) => {
    if (__DEV__) {
      console.warn('[ParadaContext] setArrived is a no-op — derive from service.startDate / status instead.');
    }
  }, []);

  // Dados do recipient
  const [recipient, setRecipient] = useState<RecipientData>(RECIPIENT_INITIAL);

  // Mídia
  const [photos, setPhotos] = useState<ImagePicker.ImagePickerAsset[]>([]);
  const [signature, setSignatureState] = useState<string | null>(null);

  // Estados de modais de mídia
  const [showSignature, setShowSignature] = useState(false);

  // Linhas da parada e a conferência delas
  const [linesState, setLinesState] = useState<LinesState>({
    lines: [],
    loading: false,
    allChecked: false,
  });

  // Check completed flag (itens de entrega)
  const [checkCompleted, setCheckCompleted] = useState(false);

  // Check completed flag (itens de retorno/devolução — direction=PICKUP)
  const [returnCheckCompleted, setReturnCheckCompleted] = useState(false);

  // Checklist
  const [checklist, setChecklist] = useState<ChecklistState>(CHECKLIST_INITIAL);

  // Observação
  const [observation, setObservation] = useState('');

  // Modais e estados de UI
  const [showNavigation, setShowNavigation] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<Map<number, { loaded: number; total: number; percentage: number }>>(new Map());

  // Estado de pagamento (cobrança na entrega)
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType | null>(null);

  // Estado do código de confirmação de entrega (short-lived — não persistido no draft).
  const [deliveryCode, setDeliveryCode] = useState('');
  const [bypassReasonCode, setBypassReasonCode] = useState<string | null>(null);
  const [bypassReasonText, setBypassReasonText] = useState('');

  // Estado do código de confirmação de retirada (short-lived — não persistido no draft).
  const [pickupCode, setPickupCode] = useState('');
  const [pickupBypassReasonCode, setPickupBypassReasonCode] = useState<string | null>(null);
  const [pickupBypassReasonText, setPickupBypassReasonText] = useState('');

  // Estado do formulário dinâmico
  const [formState, setFormState] = useState<FormState>({
    formGroups: [],
    formAnswersMap: {},
    formCompleted: false,
    loading: false,
  });

  // `isServiceStarted` volta a ser SÓ deste serviço (revisão do Task 2, findings
  // 1/3) — mesma fonte de verdade que `arrived`, como sempre foi. Continua
  // sendo o que os outros 4 consumidores (coleta/service/transfer e os
  // handleBack de *Confirmacao) esperam. A pergunta "a PORTA chegou" é
  // `isParadaAtendida`, acima, exposta separadamente.
  const isServiceStarted = isServiceStartedRaw;

  // Função de checklist (declarada antes de ser usada)
  const updateChecklist = useCallback(
    (key: keyof ChecklistState, value: boolean) => {
      setChecklist((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  // Efeito para ajustar etapa baseado no status do serviço.
  // `arrived` é derivado — nada de setArrived aqui.
  useEffect(() => {
    // TRANSFER controla a navegação por perna manualmente (a chegada na origem/destino
    // é um passo de UI, não derivado do status) — não auto-avança.
    if (!isTransfer && isServiceStarted && etapa === 1) {
      setEtapa(2);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isServiceStarted]);

  // As linhas que já vêm na resposta do serviço (evita chamada extra)
  const linhasDoServico = useMemo(() => serviceLines(service), [service]);
  // As linhas como o servidor as tem: a volta de um check que falha vai para elas, não para a tela.
  const confirmedLinesRef = useRef(new Map<string, ServiceLine>());
  // Nao limpar este mapa no reset por serviceId: na montagem os dois efeitos rodam no mesmo
  // commit e o reset, declarado depois, apagaria o que este acabou de preencher. As chaves sao
  // ids de linha (unicos entre servicos), entao sobra de outro servico e inofensiva.
  useEffect(() => {
    if (linhasDoServico && linhasDoServico.length > 0) {
      confirmedLinesRef.current = new Map(linhasDoServico.map((l) => [l.id, l]));
      setLinesState(linesStateOf(linhasDoServico));
    }
  }, [linhasDoServico]);

  // Efeito para preencher nome automaticamente quando selecionar "cliente"
  //
  // Depende de convencao: `tipo` e o `code` da opcao escolhida em minusculo, e
  // este autofill so dispara quando esse code e literalmente 'cliente' (ou seja,
  // a opcao configurada com `code: 'CLIENTE'` — o default de fabrica em
  // recipientRelations.ts). Se uma empresa cadastrar a opcao de cliente com outro
  // code (ex.: 'CONTRATANTE'), o autofill simplesmente nao dispara — o motorista
  // digita o nome na mao, sem perda de dado (mesmo caso documentado no `getLabel`
  // de SharedEtapaRecebedor.tsx). Nao inventar um mecanismo novo aqui: e um efeito
  // cosmetico, nao um gate.
  useEffect(() => {
    // Reidratacao acabou de gravar `tipo` + `nome` JUNTOS, no mesmo `setRecipient`
    // (ver `skipNextRecipientAutofillRef`, declarado com `hydratedRef`). Sem este
    // guard, este efeito le a mudanca de `tipo` (null -> o que veio do draft) como
    // se fosse uma troca de tipo em uso e zera o `nome` que acabou de ser
    // restaurado — perda silenciosa, um crash logo depois some com o nome de
    // novo. So pula UMA vez (consome a flag); depois disso o autofill volta ao
    // normal para trocas de tipo de verdade.
    if (skipNextRecipientAutofillRef.current) {
      skipNextRecipientAutofillRef.current = false;
      return;
    }
    if (recipient.tipo === 'cliente' && service) {
      const nomeCliente = service.fantasyName || service.responsible;
      if (nomeCliente) {
        setRecipient((prev) => ({ ...prev, nome: nomeCliente }));
      }
    } else if (recipient.tipo !== 'cliente' && recipient.tipo !== null) {
      setRecipient((prev) => ({ ...prev, nome: '' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipient.tipo, service]);

  // Otimizado: useEffect consolidado para atualizar todo o checklist de uma vez
  // Reduz de 3 useEffects separados para 1 único, diminuindo re-renders
  useEffect(() => {
    const docOk =
      recipient?.nome?.trim()?.length > 0 &&
      recipient?.tipoDocumento?.trim()?.length > 0 &&
      recipient?.numeroDocumento?.trim()?.length > 0;

    // Usando setChecklist diretamente para evitar dependência de updateChecklist
    // e atualizar todos os valores de uma vez
    setChecklist((prev) => ({
      ...prev,
      documento: docOk,
      foto: photos && photos.length > 0,
      signature: !!signature,
    }));
  }, [recipient?.nome, recipient?.tipoDocumento, recipient?.numeroDocumento, photos?.length, signature]);

  // Funções de navegação de etapa
  const goToNextStep = useCallback(() => {
    setEtapa((prev) => Math.min(prev + 1, 5));
  }, []);

  const goToPreviousStep = useCallback(() => {
    setEtapa((prev) => Math.max(prev - 1, 1));
  }, []);

  // Funções de recipient
  const updateRecipient = useCallback((data: Partial<RecipientData>) => {
    setRecipient((prev) => ({ ...prev, ...data }));
  }, []);

  const resetRecipient = useCallback(() => {
    setRecipient(RECIPIENT_INITIAL);
  }, []);

  // Funções de mídia
  const addFoto = useCallback((foto: ImagePicker.ImagePickerAsset) => {
    setPhotos((prev) => [...prev, foto]);
  }, []);

  const removeFoto = useCallback((index: number) => {
    setPhotos((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const setSignature = useCallback((data: string | null) => {
    setSignatureState(data);
  }, []);

  // Linhas: busca e conferência
  // Marca o serviceId cujas linhas já foram buscadas (evita loop de fetch em
  // serviços sem linhas). Resetado quando o serviceId muda.
  const linesFetchedRef = useRef<string | null>(null);

  const fetchLines = useCallback(async () => {
    // O tipo decide a rota (`/items` ou `/materials`): sem o serviço carregado, não busca.
    if (!serviceId || !service) return;

    // Se já temos as linhas do serviço, não precisa buscar novamente
    if (linhasDoServico && linhasDoServico.length > 0) {
      confirmedLinesRef.current = new Map(linhasDoServico.map((l) => [l.id, l]));
      setLinesState(linesStateOf(linhasDoServico));
      return;
    }

    // Idempotente por serviceId: serviços SEM linhas retornam lista vazia, mantendo
    // lines.length === 0 — sem este guard, o useEffect que dispara o fetch
    // (condicionado a length===0) re-chamaria infinitamente, gerando storm de
    // requests e 429 (ThrottlerException). Tenta no máximo uma vez por serviceId.
    if (linesFetchedRef.current === serviceId) return;
    linesFetchedRef.current = serviceId;

    // Se não tem linhas no serviço, busca da API
    setLinesState(prev => ({ ...prev, loading: true }));

    try {
      // Mesma chave de `useGetServiceLines`: o cache é um só (e é o que o app lê sem rede).
      const response = await fetchComCache(
        queryClient,
        ['serviceLines', serviceId, lineRoute(service.serviceType)],
        () => serviceService.getLines(serviceId, service.serviceType),
      );
      if (response.success && response.result) {
        confirmedLinesRef.current = new Map(response.result.map((l) => [l.id, l]));
        setLinesState(linesStateOf(response.result));
      } else {
        setLinesState(prev => ({ ...prev, loading: false }));
      }
    } catch (error) {
      console.error('Error fetching lines:', error);
      setLinesState(prev => ({ ...prev, loading: false }));
      // Em ERRO (ex.: 429 transitório, rede), liberamos o guard após um backoff para
      // permitir nova tentativa — mas com atraso, para não reentrar em storm/throttle.
      // (Empty-success NÃO cai aqui: mantém marcado, evitando loop em serviços sem itens.)
      const sid = serviceId;
      setTimeout(() => {
        if (linesFetchedRef.current === sid) {
          linesFetchedRef.current = null;
        }
      }, 4000);
    }
  }, [serviceId, service, linhasDoServico, queryClient]);

  const checkLine = useCallback(async (lineId: string, data: LineCheckData): Promise<boolean> => {
    if (!serviceId) return false;
    const serviceType = service?.serviceType ?? null;

    // Sem rede (ou o check caiu por rede): vai para a fila com o corpo do check mais a linha e a família, e a
    // marcação fica como em sucesso (o mesmo remendo do cache). A foto ainda no aparelho sempre vai pela fila,
    // que a sobe antes de enviar: o PATCH online não sabe o que fazer com um arquivo local.
    const fotoNoAparelho = uriNoAparelho(data.photoProof) ? data.photoProof : undefined;
    // A hora do fato: o toque, não a de enfileirar (a chamada online pode cair por timeout).
    const occurredAt = new Date().toISOString();
    const enfileirar = () => {
      const { photoProof, ...semFoto } = data;
      return queueRouteAction({
        kind: 'LINE_CHECK',
        routingId: rotaId,
        serviceId,
        payload: { ...(fotoNoAparelho ? semFoto : { ...semFoto, ...(photoProof ? { photoProof } : {}) }), lineId, family: lineRoute(serviceType) },
        ...(fotoNoAparelho ? { localFiles: [{ field: 'photoProof' as const, uris: [fotoNoAparelho] }] } : {}),
        occurredAt,
      });
    };

    // Marca na hora e envia; na falha, desfaz só esta marcação e avisa por toast (fase 3C, C5).
    // Não espera a resposta: o modal de check fecha na hora, como antes.
    void runLineCheck({
      lineId,
      data,
      confirmed: () => confirmedLinesRef.current.get(lineId),
      onConfirmed: (line) => {
        confirmedLinesRef.current.set(lineId, line);
        // O cache lido sem rede (mesma chave de `useGetServiceLines`) acompanha o check; sem invalidar,
        // que pausaria offline. Só remenda a entrada que já existe, no formato cru da resposta.
        queryClient.setQueryData<{ result?: ServiceLine[] }>(
          ['serviceLines', serviceId, lineRoute(serviceType)],
          (old) => (old?.result ? { ...old, result: old.result.map((l) => (l.id === lineId ? line : l)) } : old),
        );
      },
      marker: new Date().toISOString(),
      update: setLinesState,
      send: () =>
        fotoNoAparelho ? enfileirar() : runOrQueue(() => checkLineAsync({ serviceId, serviceType, lineId, data }), enfileirar, rotaId),
      notifyError: (message) => showToast({ message, type: 'error' }),
    });

    return true;
  }, [serviceId, service?.serviceType, checkLineAsync, showToast, queryClient, queueRouteAction, rotaId]);

  // Função para marcar check como completo
  const completeCheck = useCallback(() => {
    setCheckCompleted(true);
  }, []);

  // Função para marcar o check de retorno como completo
  const completeReturnCheck = useCallback(() => {
    setReturnCheckCompleted(true);
  }, []);

  // `hasReturn`: esta parada tem coleta/devolução no mesmo stop. Fonte de verdade é a
  // flag do backend; como fallback, inferimos da presença de linhas direction=PICKUP.
  const hasReturn = !!(service?.hasReturn || hasPickupLines(service));

  // TRANSFER: conclui a perna de COLETA na origem. Faz snapshot da evidência atual
  // (recebedor/assinatura/fotos/obs) em `pickupEvidence`, reseta os campos de evidência
  // para a perna de ENTREGA e avança o wizard para o destino.
  const commitPickupLeg = useCallback(() => {
    const photoUrls = (photos as { uri: string; __s3Url?: string }[])
      .map((p) => p.__s3Url ?? (p.uri.startsWith('http') ? p.uri : undefined))
      .filter((u): u is string => !!u);
    // Sem rede a foto fica no aparelho: guarda a URI para a conclusão enfileirada não a perder.
    const localPhotoUris = (photos as { uri: string; __s3Url?: string; __localUri?: string }[])
      .filter((p) => !p.__s3Url && !p.uri.startsWith('http'))
      .map((p) => p.__localUri ?? p.uri);
    const sigUrl = signature ?? undefined;

    setPickupEvidence({
      receivedBy: recipient.nome || undefined,
      receivedByDocumentType: recipient.numeroDocumento?.trim() ? recipient.tipoDocumento : undefined,
      receivedByDocument: recipient.numeroDocumento?.trim() || undefined,
      receivedByRelationCode: recipient.relationCode,
      receivedByRelationLabel: recipient.relationLabel,
      signatureUrl: sigUrl,
      photoUrls,
      ...(localPhotoUris.length > 0 ? { localPhotoUris } : {}),
      notes: observation || undefined,
    });

    // Reset da evidência para a perna de entrega (destino B).
    setRecipient(RECIPIENT_INITIAL);
    setPhotos([]);
    setSignatureState(null);
    setObservation('');
    setChecklist(CHECKLIST_INITIAL);
    setCheckCompleted(false);
    setDelivered(false);

    setPickupDone(true);
    setTransferLeg('delivery');
    setEtapa(1);
  }, [
    photos,
    signature,
    recipient.nome,
    recipient.tipoDocumento,
    recipient.numeroDocumento,
    recipient.relationCode,
    recipient.relationLabel,
    observation,
  ]);

  // Formulário dinâmico - se o service tem formGroups
  const hasFormGroups = !!(service?.formGroupIds && service.formGroupIds.length > 0);

  // Buscar form groups do service
  const fetchFormGroups = useCallback(async () => {
    const ids = service?.formGroupIds;
    if (!ids || ids.length === 0) return;

    setFormState(prev => ({ ...prev, loading: true }));
    try {
      const groups: FormGroupResponse[] = [];
      for (const id of ids) {
        const response = await fetchComCache(queryClient, [KEY_FORM_GROUPS, id], () => formGroupService.findOne(id));
        if (response.result) {
          groups.push(response.result);
        }
      }
      setFormState(prev => ({ ...prev, formGroups: groups, loading: false }));
    } catch (error) {
      console.error('Error fetching form groups:', error);
      setFormState(prev => ({ ...prev, loading: false }));
    }
  }, [service?.formGroupIds, queryClient]);

  // Atualizar resposta de uma pergunta
  const setFormAnswer = useCallback((questionId: string, value: string | string[]) => {
    setFormState(prev => ({
      ...prev,
      formAnswersMap: { ...prev.formAnswersMap, [questionId]: value },
    }));
  }, []);

  // Enviar respostas do formulário
  const submitFormAnswers = useCallback(async () => {
    if (!service?.id || !service?.formGroupIds) return;

    const formGroups = formState.formGroups;
    for (const fg of formGroups) {
      const formAnswers = fg.forms.map(form => ({
        formId: form.id,
        answers: form.questions
          .map(q => ({
            questionId: q.id,
            value: formState.formAnswersMap[q.id] ?? '',
          }))
          .filter(a => a.value !== '' && !(Array.isArray(a.value) && a.value.length === 0)),
      })).filter(fa => fa.answers.length > 0);

      if (formAnswers.length > 0) {
        const answer = {
          formGroupId: fg.id,
          respondedAt: new Date().toISOString(),
          entityType: FormEntityType.SERVICE,
          entityId: service.id,
          formAnswers,
        };
        // Sem rede (ou caiu por rede): a resposta vai para a fila com o mesmo corpo e o wizard segue. O id da ação
        // vai no POST (clientActionId) e é o id do item da fila: se o POST gravou e a resposta se perdeu, o back
        // reconhece a repetição em vez de criar uma segunda resposta.
        await runOrQueue(
          id => createFormGroupAnswerMutation.createFormGroupAnswer({ ...answer, clientActionId: id }),
          id => queueRouteAction({ id, kind: 'FORM_ANSWER', routingId: rotaId, serviceId: service.id, payload: { ...answer }, occurredAt: answer.respondedAt }),
          rotaId,
        );
      }
    }

    setFormState(prev => ({ ...prev, formCompleted: true }));
  }, [service?.id, formState.formGroups, formState.formAnswersMap, createFormGroupAnswerMutation, queueRouteAction, rotaId]);

  // Auto-fetch form groups quando service carregar com formGroupIds
  useEffect(() => {
    if (service?.formGroupIds && service.formGroupIds.length > 0 && formState.formGroups.length === 0 && !formState.loading) {
      fetchFormGroups();
    }
  }, [service?.formGroupIds]);

  // ========================================================================
  // Persistência do draft (in-progress evidence) — backend é fonte de verdade,
  // AsyncStorage é cache local para hidratação sem flicker.
  // ========================================================================
  const {
    draft: backendDraft,
    draftUpdatedAt: backendDraftUpdatedAt,
    isFetched: backendDraftFetched,
  } = useGetServiceDraft(serviceId);
  const { saveDraft: saveBackendDraft } = useSaveServiceDraft();

  // hydratedRef === serviceId quando aquele serviceId já foi hidratado nesta sessão.
  // Garante que (a) só hidratamos uma vez por troca de parada e
  //            (b) edições do usuário após hidratação não são sobrescritas.
  const hydratedRef = useRef<string | null>(null);
  // Marca que o PRÓXIMO disparo do efeito de autofill de nome (abaixo) veio da
  // reidratação do draft, não de uma escolha do motorista — a reidratação seta
  // `tipo` e `nome` NO MESMO `setRecipient`, e sem este guard o efeito lê o
  // `tipo` recém-restaurado como se fosse uma troca de tipo em uso e zera o
  // `nome` que acabou de vir do draft. Setado logo antes do `setRecipient` da
  // hidratação, consumido (e resetado) na primeira execução do efeito depois.
  const skipNextRecipientAutofillRef = useRef(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const SAVE_DEBOUNCE_MS = 800;

  // URIs locais já em upload — evita disparar duas vezes para a mesma foto.
  const inFlightUploadsRef = useRef<Set<string>>(new Set());
  const inFlightSignatureRef = useRef<string | null>(null);

  // Status terminal => não persistir nem hidratar nada (e limpar resíduo local).
  const isTerminalStatus =
    service?.status === ServiceStatus.COMPLETED ||
    service?.status === ServiceStatus.FAILED ||
    service?.status === ServiceStatus.CANCELED;

  // serviceId cuja hidratação voltou numa etapa posterior à confirmação (ver `draftResume`).
  // Guarda o id, e não um booleano, para não precisar de reset por serviceId.
  const [retomadaPosConfirmacao, setRetomadaPosConfirmacao] = useState<string | null>(null);

  // Reset do flag de hidratação quando o serviceId muda.
  useEffect(() => {
    hydratedRef.current = null;
    linesFetchedRef.current = null;
  }, [serviceId]);

  // Hidratação: roda 1x por serviceId, quando o draft do backend já chegou (ou falhou).
  useEffect(() => {
    if (!serviceId || !backendDraftFetched) return;
    if (hydratedRef.current === serviceId) return;
    // A etapa a restaurar depende do status do pedido: espera o serviço fresco
    // (cache velho com refetch em voo limitaria a etapa por um status defasado).
    if (!serviceProntoParaHidratar({ service, isRefetching: isServiceRefetching })) return;

    let cancelled = false;
    const run = async () => {
      if (isTerminalStatus) {
        await clearParadaDraft(serviceId);
        hydratedRef.current = serviceId;
        return;
      }

      const localDraft = await loadParadaDraft(serviceId);
      if (cancelled) return;

      const backendTs = backendDraftUpdatedAt ? new Date(backendDraftUpdatedAt).getTime() : 0;
      const localTs = localDraft?.localUpdatedAt ?? 0;

      // Last-write-wins: prefer the most recent. Em empate, preferir o local
      // (que reflete edições do usuário ainda não sincronizadas com o backend).
      let chosen: ServiceDraftData | null = null;
      if (backendDraft && backendTs > localTs) {
        chosen = backendDraft;
      } else if (localDraft) {
        chosen = localDraft;
      } else if (backendDraft) {
        chosen = backendDraft;
      }

      // Rascunho de tentativa que já acabou (pedido de volta à fila): não restaura NADA e
      // apaga do aparelho e do servidor, senão recebedor, fotos e assinatura voltam.
      if (
        chosen &&
        (await descartarRascunhoDeOutraTentativa(
          serviceId,
          { serviceType: service?.serviceType, status: service?.status, isInAttendance: service?.isInAttendance, etapa: chosen.etapa },
          { clearLocal: clearParadaDraft, clearRemote: (sid) => serviceService.clearDraft(sid) },
        ))
      ) {
        chosen = null;
      }
      if (cancelled) return;

      if (chosen) {
        if (chosen.recipient) {
          skipNextRecipientAutofillRef.current = true;
          setRecipient(draftToRecipient(chosen.recipient));
        }
        if (chosen.observation !== undefined) setObservation(chosen.observation);
        if (chosen.checklist) {
          setChecklist(prev => ({ ...prev, ...chosen.checklist }));
        }
        if (chosen.photoUrls && chosen.photoUrls.length > 0) {
          // `uri` = presigned (carrega no <Image>); `__s3Url` = chave (persistência/submissão).
          const signed = chosen.photoUrlsSigned;
          const restored = chosen.photoUrls.map((key, i) => ({
            uri: signed?.[i] ?? key,
            width: 0,
            height: 0,
            type: 'image',
            __s3Url: key,
            __uploadStatus: 'uploaded',
            __localUri: signed?.[i] ?? key,
          })) as unknown as ImagePicker.ImagePickerAsset[];
          setPhotos(restored);
        }
        if (chosen.signatureUrl) setSignatureState(chosen.signatureUrl);
        if (chosen.paymentAmountCents !== undefined && chosen.paymentAmountCents > 0) {
          // Re-format cents back into the BRL-masked string the UI expects.
          const reais = (chosen.paymentAmountCents / 100).toFixed(2).replace('.', ',');
          setPaymentAmount(`R$ ${reais}`);
        }
        if (chosen.paymentMethod) setPaymentMethod(chosen.paymentMethod as PaymentMethodType);
        if (chosen.etapa) {
          // Pedido fora de atendimento não retoma etapa adiantada (resíduo de tentativa anterior).
          const etapaRestaurada = etapaRestauradaDoRascunho({
            etapa: chosen.etapa,
            emAtendimento: isServiceStartedRaw,
            isTransfer,
          });
          setEtapa(etapaRestaurada);
          // Etapa ≥ 3 só existe depois da confirmação; sem isto as telas de check
          // (que exigem `delivered`) eram puladas ao recarregar o app.
          if (deliveredFromDraftEtapa(etapaRestaurada)) {
            setDelivered(true);
            setRetomadaPosConfirmacao(serviceId);
          }
        }
        if (chosen.formAnswers && Object.keys(chosen.formAnswers).length > 0) {
          setFormState(prev => ({
            ...prev,
            formAnswersMap: { ...prev.formAnswersMap, ...chosen.formAnswers },
          }));
        }
        // TRANSFER: restaura a perna do wizard + snapshot da evidência da origem.
        if (chosen.transferLeg) setTransferLeg(chosen.transferLeg);
        if (chosen.pickupDone) setPickupDone(true);
        const restoredPickupEvidence = draftToPickupEvidence(chosen.pickupEvidence);
        if (restoredPickupEvidence) {
          setPickupEvidence(restoredPickupEvidence);
        }
      }

      hydratedRef.current = serviceId;
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [serviceId, backendDraftFetched, backendDraft, backendDraftUpdatedAt, isTerminalStatus, service, isServiceRefetching, isServiceStartedRaw, isTransfer]);

  // Retomada depois da confirmação: o formulário já enviado não volta (o envio é POST
  // e duplicaria as respostas). Espera o serviço carregar com as respostas gravadas.
  useEffect(() => {
    if (retomadaPosConfirmacao !== serviceId) return;
    if (!formAnsweredOnServer(service)) return;
    setFormState(prev => (prev.formCompleted ? prev : { ...prev, formCompleted: true }));
  }, [retomadaPosConfirmacao, serviceId, service]);

  // Auto-upload incremental de fotos. Detecta assets adicionados ao array de fotos
  // (via MultiPhotoPicker ou diretamente via setPhotos) que ainda não têm `__s3Url`,
  // marca como 'uploading' e sobe ao S3 em background. Quando termina, troca `uri`
  // pela URL S3 e marca 'uploaded'. Em falha, marca 'failed' para retry manual.
  useEffect(() => {
    if (!serviceId || isTerminalStatus) return;

    type MaybeUploadingAsset = ImagePicker.ImagePickerAsset & {
      __s3Url?: string;
      __uploadStatus?: 'uploading' | 'uploaded' | 'failed' | 'offline';
      __localUri?: string;
    };

    const pending = (photos as MaybeUploadingAsset[]).filter(p => {
      if (p.__s3Url) return false;
      if (p.uri.startsWith('http')) return false;
      if (p.__uploadStatus === 'uploading') return false;
      if (p.__uploadStatus === 'uploaded') return false;
      if (p.__uploadStatus === 'failed') return false; // requires manual retry via retryPhotoUpload
      // Tirada sem rede: fica no aparelho até a finalização (sobe online ou vai na fila); não repete aqui.
      if (p.__uploadStatus === 'offline') return false;
      if (inFlightUploadsRef.current.has(p.uri)) return false;
      return true;
    });

    if (pending.length === 0) return;

    // Mark them as uploading synchronously (single setPhotos call) so we don't re-enter.
    const markedUris = new Set(pending.map(p => p.uri));
    // Sem rede, ou com ação desta rota ainda na fila, nem tenta: a foto fica no aparelho, sem marca de erro, e sobe
    // pela fila junto com a conclusão. Subir agora, com a fila da rota andando em sinal fraco, travava o "Finalizar"
    // em "Aguarde o upload" (teste de 17/12). Nenhuma se perde.
    if (semInternet() || vaiParaAFila(rotaId)) {
      setPhotos(prev =>
        (prev as MaybeUploadingAsset[]).map(p =>
          markedUris.has(p.uri)
            ? ({ ...p, __localUri: p.uri, __uploadStatus: 'offline' } as unknown as ImagePicker.ImagePickerAsset)
            : p,
        ),
      );
      return;
    }
    pending.forEach(p => inFlightUploadsRef.current.add(p.uri));
    setPhotos(prev =>
      (prev as MaybeUploadingAsset[]).map(p =>
        markedUris.has(p.uri)
          ? ({ ...p, __localUri: p.uri, __uploadStatus: 'uploading' } as unknown as ImagePicker.ImagePickerAsset)
          : p,
      ),
    );

    // Fire-and-forget per-asset uploads.
    pending.forEach(async (asset) => {
      try {
        const urls = await uploadMultipleServicePhotos([asset], serviceId, 'before');
        const s3Url = urls[0];
        setPhotos(prev =>
          (prev as MaybeUploadingAsset[]).map(p => {
            const localKey = p.__localUri ?? p.uri;
            if (localKey !== asset.uri) return p;
            // NÃO trocar `uri` pela key do S3: o backend retorna a KEY relativa
            // (ex.: "services/.../photo.jpg"), que o <Image> não consegue carregar
            // (miniatura em branco). Mantemos o `uri` LOCAL para o preview e guardamos
            // a key em `__s3Url` — a submissão e o filtro de pendentes usam `__s3Url`.
            return s3Url
              ? ({ ...p, __s3Url: s3Url, __uploadStatus: 'uploaded', __localUri: localKey } as unknown as ImagePicker.ImagePickerAsset)
              : ({ ...p, __uploadStatus: 'failed', __localUri: localKey } as unknown as ImagePicker.ImagePickerAsset);
          }),
        );
      } catch (err) {
        if (__DEV__) {
          console.warn('[ParadaContext] incremental photo upload failed:', err);
        }
        setPhotos(prev =>
          (prev as MaybeUploadingAsset[]).map(p => {
            const localKey = p.__localUri ?? p.uri;
            if (localKey !== asset.uri) return p;
            // Sem resposta do servidor (a rede caiu): fica no aparelho como as tiradas sem rede.
            return { ...p, __uploadStatus: erroDeRede(err) ? 'offline' : 'failed', __localUri: localKey } as unknown as ImagePicker.ImagePickerAsset;
          }),
        );
      } finally {
        inFlightUploadsRef.current.delete(asset.uri);
      }
    });
  }, [photos, serviceId, rotaId, isTerminalStatus, setPhotos]);

  // Auto-upload incremental da assinatura. Quando recebemos base64 (saveAssinatura
  // do canvas), sobe ao S3 e troca o valor por URL — assim mesmo um crash não perde
  // a assinatura coletada.
  useEffect(() => {
    if (!serviceId || isTerminalStatus) return;
    if (!signature) return;
    if (!signature.startsWith('data:')) return; // já é URL
    if (inFlightSignatureRef.current === signature) return;

    inFlightSignatureRef.current = signature;

    // Timeout defensivo: se a request travar (rede caída sem rejeição), libera
    // o ref para permitir retry em próximos renders.
    const SIGNATURE_UPLOAD_TIMEOUT_MS = 15000;
    let timedOut = false;
    const timeoutPromise = new Promise<null>((resolve) => {
      setTimeout(() => {
        timedOut = true;
        resolve(null);
      }, SIGNATURE_UPLOAD_TIMEOUT_MS);
    });

    Promise.race([uploadBase64Signature(signature, serviceId), timeoutPromise])
      .then(url => {
        if (timedOut) {
          if (__DEV__) {
            console.warn('[ParadaContext] signature upload timed out, will retry on next render');
          }
          return;
        }
        if (url) {
          setSignatureState(url);
        }
      })
      .catch(err => {
        if (__DEV__) {
          console.warn('[ParadaContext] incremental signature upload failed:', err);
        }
      })
      .finally(() => {
        inFlightSignatureRef.current = null;
      });
  }, [signature, serviceId, isTerminalStatus]);

  // Auto-save com debounce. Só roda depois da hidratação estar completa para o
  // serviceId atual. Persiste local imediatamente; backend com debounce de 800ms.
  // `finalizing` corta TUDO — durante o handleFinalizar o status do service vai virar
  // COMPLETED e qualquer save em andamento causaria erro/no-op. Cleanup limpa o timer.
  useEffect(() => {
    if (!serviceId) return;
    if (hydratedRef.current !== serviceId) return;
    if (isTerminalStatus) return;
    if (finalizing) return;

    const photoUrls = (photos as { uri: string; __s3Url?: string }[])
      .map(p => p.__s3Url ?? (p.uri.startsWith('http') ? p.uri : undefined))
      .filter((u): u is string => !!u);

    const sigUrl = signature && signature.startsWith('http') ? signature : undefined;
    const cents = paymentAmount ? parseBRLToCents(paymentAmount) : null;

    // Deriva de `recipientToDraft` em vez de repetir campo a campo (`!!recipient.nome`
    // sozinho já perdeu `relationCode`/`relationLabel` uma vez): quando `recipientType`
    // é a ÚNICA coisa que a empresa pede (ex.: "Ninguém acompanhou", tudo o mais HIDDEN),
    // o motorista só preenche a relação — sem isto, `hasContent` fica falso e o draft
    // nunca é gravado, perdendo a única evidência que existe se o app morrer aqui.
    const recipientDraft = recipientToDraft(recipient);
    const hasRecipientContent = draftHasAnyValue(recipientDraft);

    const hasContent =
      hasRecipientContent ||
      !!observation ||
      photoUrls.length > 0 ||
      !!sigUrl ||
      (cents !== null && cents > 0) ||
      !!paymentMethod ||
      Object.keys(formState.formAnswersMap).length > 0 ||
      // TRANSFER: a perna/coleta concluída é conteúdo relevante (mesmo sem recebedor),
      // para retomar a perna de entrega após crash.
      (isTransfer && (pickupDone || transferLeg === 'delivery'));

    if (!hasContent) return;

    const draft: ServiceDraftData = {
      recipient: recipientDraft,
      observation: observation || undefined,
      photoUrls: photoUrls.length > 0 ? photoUrls : undefined,
      signatureUrl: sigUrl,
      paymentAmountCents: cents !== null && cents > 0 ? cents : undefined,
      paymentMethod: paymentMethod ?? undefined,
      etapa,
      checklist,
      formAnswers:
        Object.keys(formState.formAnswersMap).length > 0 ? formState.formAnswersMap : undefined,
      // TRANSFER: estado do wizard de 2 pernas + snapshot da evidência da origem.
      ...(isTransfer
        ? {
            transferLeg,
            pickupDone,
            pickupEvidence: pickupEvidence ? pickupEvidenceToDraft(pickupEvidence) : undefined,
          }
        : {}),
    };

    // Local: gravação síncrona-rápida (cache para hidratar sem flicker / offline).
    const localDraft: ParadaDraft = { ...draft, localUpdatedAt: Date.now() };
    void saveParadaDraft(serviceId, localDraft);

    // Backend: debounced fire-and-forget. Falhas só são logadas (vide useSaveServiceDraft).
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveBackendDraft({
        id: serviceId,
        draft: { ...draft, clientDraftUpdatedAt: new Date().toISOString() },
      });
    }, SAVE_DEBOUNCE_MS);

    return () => {
      if (saveTimerRef.current) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [
    serviceId,
    isTerminalStatus,
    finalizing,
    recipient,
    observation,
    photos,
    signature,
    paymentAmount,
    paymentMethod,
    etapa,
    checklist,
    formState.formAnswersMap,
    saveBackendDraft,
    isTransfer,
    transferLeg,
    pickupDone,
    pickupEvidence,
  ]);

  // Função de reset
  const resetState = useCallback(() => {
    setEtapa(1);
    setDelivered(false);
    setRecipient(RECIPIENT_INITIAL);
    setPhotos([]);
    setSignatureState(null);
    setChecklist(CHECKLIST_INITIAL);
    setObservation('');
    setShowNavigation(false);
    setShowSuccess(false);
    setFinalizing(false);
    setShowSignature(false);
    setUploadProgress(new Map());
    setCheckCompleted(false);
    setReturnCheckCompleted(false);
    setTransferLeg('pickup');
    setPickupDone(false);
    setPickupEvidence(null);
    setLinesState({
      lines: [],
      loading: false,
      allChecked: false,
    });
    confirmedLinesRef.current = new Map();
    setPaymentAmount('');
    setPaymentMethod(null);
    setShowPaymentModal(false);
    setDeliveryCode('');
    setBypassReasonCode(null);
    setBypassReasonText('');
    setPickupCode('');
    setPickupBypassReasonCode(null);
    setPickupBypassReasonText('');
    setFormState({
      formGroups: [],
      formAnswersMap: {},
      formCompleted: false,
      loading: false,
    });
    // Limpa o draft local e o do backend (best-effort).
    if (serviceId) {
      void clearParadaDraft(serviceId);
      void serviceService.clearDraft(serviceId).catch(() => {});
    }
  }, [serviceId]);

  // Reset payment state quando o serviceId mudar — evita carregar valores da parada anterior
  useEffect(() => {
    setShowPaymentModal(false);
    setPaymentAmount('');
    setPaymentMethod(null);
    setDeliveryCode('');
    setBypassReasonCode(null);
    setBypassReasonText('');
    setPickupCode('');
    setPickupBypassReasonCode(null);
    setPickupBypassReasonText('');
  }, [serviceId]);

  const value: ParadaContextValue = {
    // Dados do serviço
    service,
    effectiveAddress,
    isLoading,
    serviceError: isError,

    // IDs
    rotaId,
    serviceId,

    // Pedidos da parada (Camada 2/3)
    pedidosDaParada,

    // Estado da etapa
    etapa,
    setEtapa,
    goToNextStep,
    goToPreviousStep,

    // Flags de estado
    arrived,
    setArrived,
    delivered,
    setDelivered,

    // Dados do recipient
    recipient,
    updateRecipient,
    resetRecipient,

    // Mídia
    photos,
    signature,
    addFoto,
    removeFoto,
    setPhotos,
    setSignature,

    // Estados de modais de mídia
    showSignature,
    setShowSignature,

    // Checklist
    checklist,
    updateChecklist,

    // Observação
    observation,
    setObservation,

    // Navegação modal
    showNavigation,
    setShowNavigation,

    // Estado de sucesso
    showSuccess,
    setShowSuccess,

    // Estado de finalização
    finalizing,
    setFinalizing,

    // Upload progress
    uploadProgress,
    setUploadProgress,

    // Linhas e a conferência delas
    linesState,
    fetchLines,
    checkLine,
    checkCompleted,
    completeCheck,

    // Coleta de retorno
    hasReturn,
    returnCheckCompleted,
    completeReturnCheck,

    // TRANSFER
    isTransfer,
    transferLeg,
    setTransferLeg,
    pickupDone,
    pickupEvidence,
    commitPickupLeg,

    // Gating de início de parada (regras configuráveis da empresa)
    canStartService,
    startBlockReason,
    completionRequirements: rules.completionRequirements,
    recipientRelations: rules.recipientRelations,

    // Utilitários
    isServiceStarted: !!isServiceStarted,
    isParadaAtendida,
    resetState,

    // Pagamento (cobrança na entrega)
    showPaymentModal,
    setShowPaymentModal,
    paymentAmount,
    setPaymentAmount,
    paymentMethod,
    setPaymentMethod,

    // Código de confirmação de entrega
    deliveryCode,
    setDeliveryCode,
    bypassReasonCode,
    setBypassReasonCode,
    bypassReasonText,
    setBypassReasonText,

    // Código de confirmação de retirada
    pickupCode,
    setPickupCode,
    pickupBypassReasonCode,
    setPickupBypassReasonCode,
    pickupBypassReasonText,
    setPickupBypassReasonText,

    // Formulário dinâmico
    formGroups: formState.formGroups,
    formAnswersMap: formState.formAnswersMap,
    formCompleted: formState.formCompleted,
    hasFormGroups,
    formLoading: formState.loading,
    fetchFormGroups,
    setFormAnswer,
    submitFormAnswers,
  };

  return (
    <ParadaContext.Provider value={value}>
      {/* Nota de SERVIÇO pinta as ações de laranja — ver `ServiceFlowTheme`. */}
      <ServiceFlowTheme serviceType={service?.serviceType}>{children}</ServiceFlowTheme>
    </ParadaContext.Provider>
  );
}

export function useParada() {
  const context = useContext(ParadaContext);
  if (!context) {
    throw new Error('useParada deve ser usado dentro de um ParadaProvider');
  }
  return context;
}
