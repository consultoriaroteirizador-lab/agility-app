import { useCallback, useEffect, useState } from 'react';

type UploadProgress = Map<number, { loaded: number; total: number; percentage: number }>;

/**
 * Etapas do wizard da parada e os estados de tela do fluxo (navegação, sucesso, finalizando, progresso de upload).
 * `'use no memo'`: ver `useParadaServico`.
 */
export function useParadaFluxo({ isTransfer, isServiceStartedRaw }: { isTransfer: boolean; isServiceStartedRaw: boolean }) {
  'use no memo';
  // Estado da etapa
  const [etapa, setEtapa] = useState(1);
  const [delivered, setDelivered] = useState(false);

  // `arrived` é derivado do status do backend (ver `isServiceStartedRaw` em `useParadaServico`).
  const arrived = isServiceStartedRaw;
  const setArrived = useCallback((_value: boolean) => {
    if (__DEV__) {
      console.warn('[ParadaContext] setArrived is a no-op — derive from service.startDate / status instead.');
    }
  }, []);

  // Modais e estados de UI
  const [showNavigation, setShowNavigation] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress>(new Map());

  const isServiceStarted = isServiceStartedRaw;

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

  // Funções de navegação de etapa
  const goToNextStep = useCallback(() => {
    setEtapa((prev) => Math.min(prev + 1, 5));
  }, []);

  const goToPreviousStep = useCallback(() => {
    setEtapa((prev) => Math.max(prev - 1, 1));
  }, []);

  /** A parte do `resetState` do provider que cabe a este hook. */
  const resetFluxo = useCallback(() => {
    setEtapa(1);
    setDelivered(false);
    setShowNavigation(false);
    setShowSuccess(false);
    setFinalizing(false);
    setUploadProgress(new Map());
  }, []);

  return {
    etapa,
    setEtapa,
    goToNextStep,
    goToPreviousStep,
    arrived,
    setArrived,
    delivered,
    setDelivered,
    showNavigation,
    setShowNavigation,
    showSuccess,
    setShowSuccess,
    finalizing,
    setFinalizing,
    uploadProgress,
    setUploadProgress,
    resetFluxo,
  };
}
