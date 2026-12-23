import { useCallback, useEffect, useRef, useState } from 'react';

import type * as ImagePicker from 'expo-image-picker';

import type { useFindOneService } from '@/domain/agility/service/useCase';

import { TIPO_DOCUMENTO_PADRAO } from '../_utils/paradaDraftMapping';

import type { ChecklistState, RecipientData } from './paradaContext.types';

const RECIPIENT_INITIAL: RecipientData = {
  tipo: null,
  nome: '',
  // O auto-save não conta este padrão como conteúdo (`draftHasAnyValue`): os dois têm de andar juntos.
  tipoDocumento: TIPO_DOCUMENTO_PADRAO,
  numeroDocumento: '',
};

const CHECKLIST_INITIAL: ChecklistState = {
  documento: false,
  foto: false,
  signature: false,
};

/**
 * A evidência que o motorista junta na parada: recebedor, fotos, assinatura, checklist e observação. Inclui o
 * autofill do nome do cliente e o checklist derivado. `'use no memo'`: ver `useParadaServico`.
 */
export function useParadaEvidencia({ service }: { service: ReturnType<typeof useFindOneService>['service'] }) {
  'use no memo';
  // Dados do recipient
  const [recipient, setRecipient] = useState<RecipientData>(RECIPIENT_INITIAL);

  // Mídia
  const [photos, setPhotos] = useState<ImagePicker.ImagePickerAsset[]>([]);
  const [signature, setSignatureState] = useState<string | null>(null);

  // Estados de modais de mídia
  const [showSignature, setShowSignature] = useState(false);

  // Checklist
  const [checklist, setChecklist] = useState<ChecklistState>(CHECKLIST_INITIAL);

  // Observação
  const [observation, setObservation] = useState('');

  // Marca que o PRÓXIMO disparo do efeito de autofill de nome (abaixo) veio da
  // reidratação do draft, não de uma escolha do motorista — a reidratação seta
  // `tipo` e `nome` NO MESMO `setRecipient`, e sem este guard o efeito lê o
  // `tipo` recém-restaurado como se fosse uma troca de tipo em uso e zera o
  // `nome` que acabou de vir do draft. Setado logo antes do `setRecipient` da
  // hidratação, consumido (e resetado) na primeira execução do efeito depois.
  const skipNextRecipientAutofillRef = useRef(false);

  // Função de checklist (declarada antes de ser usada)
  const updateChecklist = useCallback(
    (key: keyof ChecklistState, value: boolean) => {
      setChecklist((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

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

  /** Limpa a evidência para a próxima perna (TRANSFER) — mesmos campos que `commitPickupLeg` zerava. */
  const limparEvidencia = useCallback(() => {
    setRecipient(RECIPIENT_INITIAL);
    setPhotos([]);
    setSignatureState(null);
    setObservation('');
    setChecklist(CHECKLIST_INITIAL);
  }, []);

  /** A parte do `resetState` do provider que cabe a este hook. */
  const resetEvidencia = useCallback(() => {
    setRecipient(RECIPIENT_INITIAL);
    setPhotos([]);
    setSignatureState(null);
    setChecklist(CHECKLIST_INITIAL);
    setObservation('');
    setShowSignature(false);
  }, []);

  return {
    recipient,
    setRecipient,
    updateRecipient,
    resetRecipient,
    photos,
    setPhotos,
    signature,
    setSignatureState,
    setSignature,
    addFoto,
    removeFoto,
    showSignature,
    setShowSignature,
    checklist,
    setChecklist,
    updateChecklist,
    observation,
    setObservation,
    skipNextRecipientAutofillRef,
    limparEvidencia,
    resetEvidencia,
  };
}
