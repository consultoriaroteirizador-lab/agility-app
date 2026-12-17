import { Alert, NativeModules, Platform } from 'react-native';

import BackgroundGeolocation from 'react-native-background-geolocation';

/**
 * Isenção de otimização de bateria (Android). Fabricantes agressivos matam o rastreamento com a tela desligada;
 * com a isenção, a central continua vendo a posição. O app explica antes, e a tela do sistema abre uma vez só:
 * o SDK guarda que ela foi mostrada (`seen`).
 */

export const BATTERY_PROMPT = {
  title: 'Manter o rastreamento ativo',
  message:
    'Para a central ver sua posição com a tela desligada, o app precisa ficar fora da economia de bateria. ' +
    'Na próxima tela, toque em Permitir.',
  cancel: 'Agora não',
  confirm: 'Abrir ajuste',
} as const;

type SettingsRequest = { action: string; seen: boolean };

export type BatteryOptimizationDeps = {
  isAndroid: boolean;
  isIgnoring: () => Promise<boolean>;
  request: () => Promise<SettingsRequest>;
  confirm: (prompt: typeof BATTERY_PROMPT) => Promise<boolean>;
  show: (args: { action: string }) => Promise<unknown>;
};

export type BatteryPromptOutcome = 'skipped' | 'already' | 'declined' | 'shown' | 'failed';

function confirmWithAlert(prompt: typeof BATTERY_PROMPT): Promise<boolean> {
  return new Promise((resolve) => {
    Alert.alert(
      prompt.title,
      prompt.message,
      [
        { text: prompt.cancel, style: 'cancel', onPress: () => resolve(false) },
        { text: prompt.confirm, onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}

const defaultDeps: BatteryOptimizationDeps = {
  isAndroid: Platform.OS === 'android',
  isIgnoring: () => BackgroundGeolocation.deviceSettings.isIgnoringBatteryOptimizations(),
  request: () => BackgroundGeolocation.deviceSettings.showIgnoreBatteryOptimizations(),
  confirm: confirmWithAlert,
  // `deviceSettings.show(request)` do SDK 5.0.3 referencia `args`, que não existe, e sempre lança
  // ReferenceError: a tela nunca abria. O método nativo só precisa da ação.
  show: (args) => NativeModules.RNBackgroundGeolocation.showSettings(args),
};

/** Uma pergunta por sessão do app: "Agora não" volta a ser perguntado só na próxima abertura. */
let inFlight: Promise<BatteryPromptOutcome> | null = null;
let askedThisSession = false;

/** Só para testes. */
export function resetBatteryPromptForTests(): void {
  inFlight = null;
  askedThisSession = false;
}

async function run(deps: BatteryOptimizationDeps): Promise<BatteryPromptOutcome> {
  try {
    if (await deps.isIgnoring()) return 'already';
    const request = await deps.request();
    if (request.seen) return 'already';
    askedThisSession = true;
    if (!(await deps.confirm(BATTERY_PROMPT))) return 'declined';
    await deps.show({ action: request.action });
    return 'shown';
  } catch (error) {
    console.warn('[BGGeolocation] Isenção de otimização de bateria indisponível:', error);
    return 'failed';
  }
}

/**
 * Oferece a isenção se o app ainda não a tem e a tela nunca foi mostrada. Não lança: falha vira `failed`.
 * Chamar depois do `start()` do rastreamento, sem esperar: o diálogo aguarda o motorista e não pode segurar o GPS.
 */
export function offerBatteryOptimizationExemption(deps: BatteryOptimizationDeps = defaultDeps): Promise<BatteryPromptOutcome> {
  if (!deps.isAndroid || askedThisSession) return Promise.resolve('skipped');
  if (inFlight) return inFlight;
  inFlight = run(deps).finally(() => {
    inFlight = null;
  });
  return inFlight;
}
