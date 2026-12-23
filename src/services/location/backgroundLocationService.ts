/**
 * Serviço de Background Geolocation usando o SDK da TransistorSoft
 * 
 * Este serviço gerencia o rastreamento de localização em segundo plano
 * com otimização de bateria através de detecção de movimento via acelerômetro.
 * 
 * Documentação: https://transistorsoft.github.io/react-native-background-geolocation/
 */

import { Platform } from 'react-native';

import BackgroundGeolocation, {
  Location,
  State,
  MotionChangeEvent,
  MotionActivityEvent,
  ProviderChangeEvent,
  HttpEvent,
  GeofenceEvent,
  GeofencesChangeEvent,
  HeartbeatEvent,
  Subscription,
} from 'react-native-background-geolocation';

import { isDevelopment } from '@/config/environment';
import { urls } from '@/config/urls';

import { offerBatteryOptimizationExemption } from './batteryOptimization';
import { createSingleFlight } from './singleFlight';
import type { TrackingToken } from './trackingToken';

// Interface para configuração do setConfig
interface GeolocationSetConfig {
  extras?: Record<string, unknown>;
  http?: {
    headers?: Record<string, string>;
  };
  authorization?: {
    strategy: 'JWT';
    accessToken: string;
    refreshToken?: string;
    refreshUrl?: string;
    refreshPayload?: Record<string, unknown>;
    refreshHeaders?: Record<string, string>;
    expires?: number;
  };
}

// Tipos exportados
export type LocationData = {
  latitude: number;
  longitude: number;
  accuracy: number;
  speed: number | null;
  heading: number | null;
  timestamp: string;
  isMoving: boolean;
  activityType: string | null;
  odometer: number;
  uuid: string;
};

export type GeofenceData = {
  identifier: string;
  latitude: number;
  longitude: number;
  radius: number;
  notifyOnEntry: boolean;
  notifyOnExit: boolean;
  notifyOnDwell: boolean;
  loiteringDelay?: number;
  extras?: Record<string, any>;
};

export type TrackingState = {
  isInitialized: boolean;
  isTracking: boolean;
  isEnabled: boolean;
  driverId: string | null;
};

export type TrackingAuthConfig = {
  driverId: string;
  accessToken: string;
  tenantId: string;
  /** Refresh token do Keycloak — permite o SDK renovar o JWT em background. */
  refreshToken?: string;
  /** Expiração do access token em epoch SEGUNDOS (opcional). */
  expiresAt?: number;
  /**
   * Token só de rastreamento (`trk_`). Presente, o SDK recebe só `Authorization: Bearer trk_…` e nada do JWT nem do
   * refresh token. Ausente (rota ainda não publicada, ou falha sem guardado), o comportamento de antes, com o JWT.
   */
  trackingToken?: TrackingToken;
};

// Estado do serviço
let trackingState: TrackingState = {
  isInitialized: false,
  isTracking: false,
  isEnabled: false,
  driverId: null,
};

// Subscriptions para cleanup
let subscriptions: Subscription[] = [];

// Callbacks
type LocationCallback = (location: LocationData) => void;
type GeofenceCallback = (event: GeofenceEvent) => void;
type MotionCallback = (isMoving: boolean) => void;

/** Tokens extraídos da resposta do refreshUrl quando o SDK renova o JWT. */
type AuthRefreshCallback = (tokens: { accessToken?: string; refreshToken?: string }) => void;

let locationCallbacks: LocationCallback[] = [];
let geofenceCallbacks: GeofenceCallback[] = [];
let motionCallbacks: MotionCallback[] = [];
let authRefreshCallbacks: AuthRefreshCallback[] = [];

/**
 * Nesta sessão do SDK já foi gravado um bloco `authorization` (modo JWT, com o refresh token). O `setConfig` só
 * acrescenta à config (doc do SDK), e a doc não mostra como tirar uma chave: quem passa para o `trk_` no meio da
 * sessão sobrescreve o bloco (refresh token vazio, accessToken = trk_). O `ready({ reset: true })` da próxima
 * abertura regrava a config inteira, já sem o bloco.
 */
let authorizationBlockWritten = false;

/** Bloco que substitui o do modo JWT: nenhum refresh token fica gravado, e o Bearer automático do SDK é o trk_. */
const neutralAuthorization = (t: TrackingToken) => ({
  strategy: 'JWT' as const,
  accessToken: t.token,
  refreshToken: '',
  expires: Math.floor(Date.parse(t.expiresAt) / 1000),
});

/**
 * Configurações padrão do Background Geolocation
 * Na v5.x, a configuração usa namespaces aninhados
 * @see https://transistorsoft.github.io/react-native-background-geolocation/
 */
const getDefaultConfig = (authConfig: TrackingAuthConfig) => {
  const trk = authConfig.trackingToken;
  // Com o trk_, nada do JWT nem do refresh token entra na config que o SDK grava em disco.
  const hasRefresh = !trk && !!authConfig.refreshToken;

  // SEMPRE envia o header Authorization. O bloco `authorization` (abaixo) é só um
  // bônus de auto-refresh em background; não dá pra depender dele sozinho — se o
  // SDK não aplicar o Bearer, as requisições vão sem token e o backend devolve 401.
  // O header é atualizado a cada refresh de token (updateBackgroundGeolocationAuth).
  const httpHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-tenant-id': authConfig.tenantId,
    Authorization: `Bearer ${trk ? trk.token : authConfig.accessToken}`,
  };

  const authorization = hasRefresh
    ? {
        strategy: 'JWT' as const,
        accessToken: authConfig.accessToken,
        refreshToken: authConfig.refreshToken,
        refreshUrl: `${urls.identity}/auth/refresh-token/native`,
        refreshPayload: { refresh_token: '{refreshToken}' },
        ...(authConfig.expiresAt ? { expires: authConfig.expiresAt } : {}),
      }
    : undefined;

  return {
  // Geolocation Config (v5.x namespace)
  geolocation: {
    desiredAccuracy: BackgroundGeolocation.DesiredAccuracy.High,
    distanceFilter: 10, // 10 metros
    stationaryRadius: 25, // 25 metros parado
    stopTimeout: 5, // 5 minutos parado antes de desligar GPS
    disableElasticity: false,
    elasticityMultiplier: 1,
  },

  // Logger Config (v5.x namespace)
  logger: {
    // debug:true faz o SDK tocar SONS (bipes) a cada evento de localização/
    // movimento — atrapalha o teste em campo. Mantido sempre false; logLevel
    // (sem som) continua dando logs verbosos em dev.
    debug: false,
    logLevel: __DEV__
      ? BackgroundGeolocation.LogLevel.Verbose
      : BackgroundGeolocation.LogLevel.Off,
    maxLogsToPersist: 100,
  },

  // Reaplica esta config a CADA ready()/launch. Sem isso o SDK mantém a config
  // persistida da 1ª instalação e ignora mudanças (ex.: header de auth, refreshUrl),
  // o que deixava requisições saindo com config antiga → 401.
  reset: true,

  // Heartbeat: mantém o "visto por último" fresco quando o motorista está
  // disponível e parado. Top-level (config flat do SDK). iOS exige
  // preventSuspend:true pro onHeartbeat disparar; Android mínimo 60s.
  heartbeatInterval: 60,
  preventSuspend: true,

  // Pede permissão de localização "Sempre" (background). Sem isso o SO mata o
  // tracking ao sair do app, anulando o stopOnTerminate:false.
  locationAuthorizationRequest: 'Always' as const,

  // App Config (v5.x namespace)
  app: {
    stopOnTerminate: false, // Continua após fechar app
    startOnBoot: true, // Inicia no boot do dispositivo
  },

  // HTTP Config (v5.x namespace)
  http: {
    url: `${urls.agilityApi}/tracking/locations`, // Endpoint batch do backend (plural)
    method: 'POST' as const,
    autoSync: true, // Envia automaticamente cada localização
    autoSyncThreshold: 5, // Envia após 5 localizações
    batchSync: true, // Envia em batch
    maxBatchSize: 50, // Máximo de 50 localizações por request
    maxRecordsToPersist: -1, // Sem limite de registros
    httpTimeout: 60000,
    headers: httpHeaders,
    // NOTA: params e extras no http config podem não ser aplicados ao body
    // Vamos usar o extras global (fora do http) para garantir
  },

  // Authorization (JWT) — o SDK aplica `Authorization: Bearer {accessToken}` em
  // cada request E renova o token sozinho ao expirar / receber 401, INCLUSIVE
  // com o app em background ou terminado (o refresh roda no processo nativo).
  // refreshUrl usa a variante /native, que devolve os tokens no top-level (sem o
  // envelope { result }) para o parser do SDK encontrar access_token/refresh_token.
  ...(authorization ? { authorization } : {}),

  // Extras GLOBAL - Este é aplicado a CADA localização no body
  extras: {
    driver_id: authConfig.driverId,
    app_version: '1.0.0',
    platform: Platform.OS,
  },

  // Notification Config (Android) (v5.x namespace)
  notification: {
    title: 'Agility App',
    text: 'Rastreamento de rota ativo',
    channelName: 'Rastreamento',
    smallIcon: 'mipmap/ic_notification',
    priority: BackgroundGeolocation.NotificationPriority.High,
  },

  // Activity Recognition Config (v5.x namespace)
  activityRecognition: {
    stopTimeout: 5, // 5 minutos sem movimento para parar
  },
  };
};

/**
 * Força uma leitura de posição imediata (persiste + POSTa). Usado no report
 * imediato ao ficar disponível, pra o motorista aparecer rápido no mapa.
 *
 * O `syncNow()` no fim NÃO é redundante com o `autoSync` da config — é o que
 * torna este report de fato imediato. `persist: true` apenas ENFILEIRA a
 * posição no banco local do SDK, e o POST automático só dispara quando a fila
 * chega ao `autoSyncThreshold` (5). Parado, o motorista nunca completa o lote:
 * medido no dev em 11/08/2026, a posição capturada às 13:53:51 só chegou ao
 * servidor às 13:59:35 — 5min44s presa no aparelho, junto com outras 4.
 *
 * O flush roda mesmo se a leitura falhar: sem coordenada nova ainda pode haver
 * posições presas de lotes anteriores, e esvaziar é melhor que o motorista
 * sumir do mapa. `syncNow` trata o próprio erro, então esta função nunca
 * rejeita — importa porque o `LocationTrackingProvider` a chama com `void`.
 */
export async function requestCurrentPosition(): Promise<void> {
  try {
    await BackgroundGeolocation.getCurrentPosition({ samples: 1, persist: true });
  } catch (err) {
    console.warn('[BGGeolocation] requestCurrentPosition falhou:', err);
  }

  await syncNow();
}

/**
 * Inicializa o serviço de Background Geolocation
 */
export async function initializeBackgroundGeolocation(authConfig: TrackingAuthConfig): Promise<State> {
  if (trackingState.isInitialized) {
    console.log('[BGGeolocation] Já inicializado');
    return BackgroundGeolocation.getState();
  }

  console.log('[BGGeolocation] Inicializando serviço...');
  console.log('[BGGeolocation] driverId:', authConfig.driverId);

  // Registrar listeners de eventos
  setupEventListeners();

  // Obter configurações
  const config = getDefaultConfig(authConfig);

  // Ready do plugin - usando any pois o tipo Config da v5.x não está completamente tipado
  const state = await BackgroundGeolocation.ready(config as any);
  // reset:true regravou a config inteira: só há bloco authorization se esta config tem.
  authorizationBlockWritten = 'authorization' in config;

  trackingState.isInitialized = true;
  trackingState.driverId = authConfig.driverId;
  trackingState.isEnabled = state.enabled;

  console.log('[BGGeolocation] Serviço inicializado:', {
    enabled: state.enabled,
    driverId: authConfig.driverId,
    tenantId: authConfig.tenantId ? '***' : 'missing',
  });

  return state;
}

/**
 * Configura os listeners de eventos do SDK
 */
function setupEventListeners() {
  // Limpar subscriptions anteriores
  subscriptions.forEach(sub => sub.remove());
  subscriptions = [];

  // Evento: Nova localização
  subscriptions.push(
    BackgroundGeolocation.onLocation(onLocationHandler, (error) => {
      console.error('[BGGeolocation] Erro no onLocation:', error);
    })
  );

  // Evento: Mudança de movimento (parado/movendo)
  subscriptions.push(
    BackgroundGeolocation.onMotionChange(onMotionChangeHandler)
  );

  // Evento: Mudança de atividade (andando, dirigindo, etc)
  subscriptions.push(
    BackgroundGeolocation.onActivityChange(onActivityChangeHandler)
  );

  // Evento: Mudança de provider (GPS habilitado/desabilitado)
  subscriptions.push(
    BackgroundGeolocation.onProviderChange(onProviderChangeHandler)
  );

  // Evento: HTTP response
  subscriptions.push(
    BackgroundGeolocation.onHttp(onHttpHandler)
  );

  // Evento: Authorization (refresh automático de JWT). Disparado quando o SDK
  // bate no refreshUrl após 401/expiração. success=false = refresh token também
  // expirou → o app precisará de re-login (tratado quando voltar ao foreground).
  subscriptions.push(
    BackgroundGeolocation.onAuthorization((event) => {
      if (event.success) {
        console.log('[BGGeolocation] JWT renovado automaticamente pelo SDK');
        // Propaga os tokens novos para quem quiser gravá-los de volta no app
        // (mantém JS e SDK em sincronia e evita refresh token defasado/revogado).
        const tokens = extractRefreshedTokens(event.response);
        if (tokens.accessToken) {
          authRefreshCallbacks.forEach((cb) => {
            try {
              cb(tokens);
            } catch (e) {
              console.error('[BGGeolocation] Erro no callback de auth refresh:', e);
            }
          });
        }
      } else {
        console.warn('[BGGeolocation] Falha ao renovar JWT (refresh token expirado?):', event.error);
      }
    })
  );

  // Evento: Heartbeat
  subscriptions.push(
    BackgroundGeolocation.onHeartbeat(onHeartbeatHandler)
  );

  // Evento: Geofences
  subscriptions.push(
    BackgroundGeolocation.onGeofence(onGeofenceHandler)
  );

  // Evento: Mudança na lista de geofences
  subscriptions.push(
    BackgroundGeolocation.onGeofencesChange(onGeofencesChangeHandler)
  );

  console.log('[BGGeolocation] Event listeners configurados');
}

/**
 * Converte Location do SDK para LocationData
 */
function locationToData(location: Location): LocationData {
  return {
    latitude: location.coords.latitude,
    longitude: location.coords.longitude,
    accuracy: location.coords.accuracy,
    speed: location.coords.speed ?? null,
    heading: location.coords.heading ?? null,
    timestamp: location.timestamp,
    isMoving: location.is_moving,
    activityType: location.activity?.type ?? null,
    odometer: location.odometer,
    uuid: location.uuid,
  };
}

/**
 * Handler: Nova localização recebida
 */
function onLocationHandler(location: Location) {
  const locationData = locationToData(location);

  if (isDevelopment || __DEV__) {
    console.log('[BGGeolocation] onLocation:', {
      lat: locationData.latitude.toFixed(6),
      lng: locationData.longitude.toFixed(6),
      accuracy: locationData.accuracy.toFixed(1),
      isMoving: locationData.isMoving,
      activity: locationData.activityType,
      extras: location.extras, // Log extras to verify
    });
  }

  // Notificar callbacks
  locationCallbacks.forEach(cb => {
    try {
      cb(locationData);
    } catch (e) {
      console.error('[BGGeolocation] Erro no callback de localização:', e);
    }
  });
}

/**
 * Handler: Mudança de estado de movimento
 */
function onMotionChangeHandler(event: MotionChangeEvent) {
  console.log('[BGGeolocation] onMotionChange:', {
    isMoving: event.isMoving,
    location: {
      lat: event.location.coords.latitude.toFixed(6),
      lng: event.location.coords.longitude.toFixed(6),
    },
    extras: event.location.extras, // Log extras
  });

  trackingState.isTracking = event.isMoving;

  // Notificar callbacks
  motionCallbacks.forEach(cb => {
    try {
      cb(event.isMoving);
    } catch (e) {
      console.error('[BGGeolocation] Erro no callback de movimento:', e);
    }
  });
}

/**
 * Handler: Mudança de atividade detectada
 */
function onActivityChangeHandler(event: MotionActivityEvent) {
  console.log('[BGGeolocation] onActivityChange:', {
    activity: event.activity,
    confidence: event.confidence,
  });
}

/**
 * Handler: Mudança no provider de localização
 */
function onProviderChangeHandler(event: ProviderChangeEvent) {
  console.log('[BGGeolocation] onProviderChange:', {
    enabled: event.enabled,
    status: event.status,
    network: event.network,
    gps: event.gps,
  });

  if (!event.enabled) {
    console.warn('[BGGeolocation] GPS desabilitado pelo usuário');
  }
}

/**
 * Handler: Resposta HTTP do servidor
 */
function onHttpHandler(event: HttpEvent) {
  if (isDevelopment || __DEV__) {
    console.log('[BGGeolocation] onHttp:', {
      status: event.status,
      responseText: event.responseText?.substring(0, 200),
    });
  }

  if (event.status >= 400) {
    console.error('[BGGeolocation] Erro HTTP:', event.status, event.responseText);
  }
}

/**
 * Handler: Heartbeat periódico
 *
 * Exportado só para o teste: a regressão que este handler já teve não aparece
 * em nenhuma assinatura, só no que ele DEIXA de chamar.
 *
 * O heartbeat NÃO engaja o GPS sozinho (`event.location` é só o último
 * conhecido), então forçamos uma leitura fresca. Mas ler não basta:
 * `getCurrentPosition({ persist: true })` apenas ENFILEIRA no banco local do
 * SDK, e o POST só sai quando a fila chega ao `autoSyncThreshold` (5) — ver o
 * JSDoc de `requestCurrentPosition`, que documenta a medição.
 *
 * Este handler chamava `getCurrentPosition` sem o flush, e o comentário aqui
 * afirmava que ele "persiste + POSTa". Não POSTava. Parado, o motorista gera
 * uma posição por minuto e nunca completa o lote sozinho: as cinco só saíam
 * juntas ~5min depois, e o "visto por último" que este heartbeat existe para
 * manter fresco ficava velho exatamente no caso que ele deveria cobrir.
 *
 * `requestCurrentPosition` é a sequência completa (ler + esvaziar a fila), já
 * testada, e que NUNCA rejeita — por isso o `void` aqui não esconde erro: ela
 * trata os dela. Reusar em vez de repetir metade é o que impede a regressão de
 * voltar pela terceira vez.
 */
export function onHeartbeatHandler(event: HeartbeatEvent) {
  console.log('[BGGeolocation] onHeartbeat:', {
    location: event.location ? {
      lat: event.location.coords.latitude.toFixed(6),
      lng: event.location.coords.longitude.toFixed(6),
    } : null,
  });

  void requestCurrentPosition();
}

/**
 * Handler: Evento de geofence
 */
function onGeofenceHandler(event: GeofenceEvent) {
  console.log('[BGGeolocation] onGeofence:', {
    identifier: event.identifier,
    action: event.action,
    location: {
      lat: event.location.coords.latitude.toFixed(6),
      lng: event.location.coords.longitude.toFixed(6),
    },
  });

  // Notificar callbacks
  geofenceCallbacks.forEach(cb => {
    try {
      cb(event);
    } catch (e) {
      console.error('[BGGeolocation] Erro no callback de geofence:', e);
    }
  });
}

/**
 * Handler: Mudança na lista de geofences
 */
function onGeofencesChangeHandler(event: GeofencesChangeEvent) {
  console.log('[BGGeolocation] onGeofencesChange:', {
    on: event.on.map(g => g.identifier),
    off: event.off,
  });
}

/**
 * Atualiza apenas os headers de autenticação no SDK sem reiniciar o tracking.
 * Necessário após refresh do JWT: o SDK guarda os headers no estado do plugin
 * no momento do init, então requisições HTTP subsequentes usariam o token
 * antigo e retornariam 401 até que o tracking fosse reiniciado.
 */
export async function updateBackgroundGeolocationAuth(
  authConfig: Pick<TrackingAuthConfig, 'accessToken' | 'tenantId' | 'refreshToken' | 'expiresAt' | 'trackingToken'>
): Promise<void> {
  if (!trackingState.isInitialized) {
    return;
  }

  // Modo trk_: só o header. A rotação do JWT não muda nada aqui.
  const trk = authConfig.trackingToken;
  if (trk) {
    await BackgroundGeolocation.setConfig({
      http: { headers: { Authorization: `Bearer ${trk.token}`, 'x-tenant-id': authConfig.tenantId } },
      ...(authorizationBlockWritten ? { authorization: neutralAuthorization(trk) } : {}),
    } as unknown as Parameters<typeof BackgroundGeolocation.setConfig>[0]);
    return;
  }

  // SEMPRE atualiza o header Authorization (token novo). Com refresh token,
  // atualiza também o bloco `authorization` para manter o auto-refresh nativo.
  const headers: Record<string, string> = {
    Authorization: `Bearer ${authConfig.accessToken}`,
    'x-tenant-id': authConfig.tenantId,
  };

  if (authConfig.refreshToken) {
    await BackgroundGeolocation.setConfig({
      http: { headers },
      authorization: {
        strategy: 'JWT',
        accessToken: authConfig.accessToken,
        refreshToken: authConfig.refreshToken,
        refreshUrl: `${urls.identity}/auth/refresh-token/native`,
        refreshPayload: { refresh_token: '{refreshToken}' },
        ...(authConfig.expiresAt ? { expires: authConfig.expiresAt } : {}),
      },
    } as unknown as Parameters<typeof BackgroundGeolocation.setConfig>[0]);
    authorizationBlockWritten = true;
    return;
  }

  await BackgroundGeolocation.setConfig({
    http: { headers },
  } as unknown as Parameters<typeof BackgroundGeolocation.setConfig>[0]);
}

/**
 * Inicia o rastreamento de localização.
 *
 * Pré-condição: o SDK precisa estar inicializado (via initializeBackgroundGeolocation).
 * Headers HTTP de autenticação são gerenciados separadamente por
 * updateBackgroundGeolocationAuth — esta função NÃO os toca para evitar
 * resetar config em todo refresh de token.
 */
/**
 * Garante a permissão de localização "Sempre" (Always / ACCESS_BACKGROUND_LOCATION).
 * A isenção de otimização de bateria fica em `offerBatteryOptimizationExemption`, chamada depois do start:
 * o diálogo espera o motorista e não pode segurar o GPS.
 * Best-effort: falhas não bloqueiam o tracking, apenas logam.
 */
export async function ensureTrackingPermissions(): Promise<void> {
  try {
    const status = await BackgroundGeolocation.requestPermission();
    console.log('[BGGeolocation] Permissão de localização:', status);
  } catch (error) {
    console.warn('[BGGeolocation] Falha ao solicitar permissão de localização:', error);
  }
}

/**
 * Trava do start. O SDK rejeita um `start()` emitido enquanto outro não
 * terminou (`Waiting for previous start action to complete`), e o efeito do
 * `LocationTrackingProvider` re-dispara com facilidade — deps como `driverId` e
 * `trackingEnabled` chegam de queries que resolvem em momentos diferentes.
 *
 * A trava fica AQUI, colada na chamada nativa, e não no `startLocationTracking`:
 * assim protege todos os caminhos de start, não só o que passa por aquele
 * wrapper. Ver `singleFlight.ts` para o porquê de uma flag não bastar.
 */
const startSingleFlight = createSingleFlight<void>();

export async function startBackgroundTracking(driverId: string): Promise<void> {
  return startSingleFlight(driverId, () => doStartBackgroundTracking(driverId));
}

async function doStartBackgroundTracking(driverId: string): Promise<void> {
  console.log('[BGGeolocation] Iniciando tracking para driver:', driverId);

  if (!trackingState.isInitialized) {
    console.warn('[BGGeolocation] SDK não inicializado, abortando start');
    return;
  }

  // Garante a permissão "Sempre" antes de ligar o GPS.
  await ensureTrackingPermissions();

  // Garantir que driver_id esteja anexado a cada localização (extras é leve).
  await BackgroundGeolocation.setConfig({
    extras: {
      driver_id: driverId,
      app_version: '1.0.0',
      platform: Platform.OS,
    },
  } as unknown as Parameters<typeof BackgroundGeolocation.setConfig>[0]);

  // Com stopOnTerminate:false o `ready()` religa sozinho o GPS que ficou ligado
  // da última abertura. Um start por cima desse religamento é recusado
  // ("Waiting for previous start action to complete"), e o erro pulava o resto.
  const { enabled } = await BackgroundGeolocation.getState();
  if (enabled) {
    console.log('[BGGeolocation] SDK já religado pelo ready, sem novo start');
  } else {
    await BackgroundGeolocation.start();
  }

  trackingState.isTracking = true;
  trackingState.isEnabled = true;
  trackingState.driverId = driverId;

  console.log('[BGGeolocation] Tracking iniciado com sucesso');

  // Sem await: o diálogo espera o motorista, e o GPS já está ligado.
  void offerBatteryOptimizationExemption();
}

/**
 * Para o rastreamento de localização
 */
export async function stopBackgroundTracking(): Promise<void> {
  console.log('[BGGeolocation] Parando tracking...');

  if (!trackingState.isInitialized) {
    console.log('[BGGeolocation] Serviço não estava inicializado');
    return;
  }

  await BackgroundGeolocation.stop();

  trackingState.isTracking = false;
  trackingState.isEnabled = false;

  console.log('[BGGeolocation] Tracking parado');
}

/**
 * Obtém a posição atual
 */
export async function getCurrentPosition(): Promise<LocationData | null> {
  try {
    const location = await BackgroundGeolocation.getCurrentPosition({
      timeout: 30,
      samples: 3,
      desiredAccuracy: BackgroundGeolocation.DesiredAccuracy.High,
      persist: true,
    });

    return locationToData(location);
  } catch (error) {
    console.error('[BGGeolocation] Erro ao obter posição atual:', error);
    return null;
  }
}

/**
 * Obtém o odômetro (distância percorrida em metros)
 */
export async function getOdometer(): Promise<number> {
  try {
    const odometer = await BackgroundGeolocation.getOdometer();
    return odometer;
  } catch (error) {
    console.error('[BGGeolocation] Erro ao obter odômetro:', error);
    return 0;
  }
}

/**
 * Reseta o odômetro
 */
export async function resetOdometer(): Promise<void> {
  try {
    await BackgroundGeolocation.resetOdometer();
    console.log('[BGGeolocation] Odômetro resetado');
  } catch (error) {
    console.error('[BGGeolocation] Erro ao resetar odômetro:', error);
  }
}

/**
 * Adiciona geofences para monitoramento
 */
export async function addGeofences(geofences: GeofenceData[]): Promise<void> {
  try {
    await BackgroundGeolocation.addGeofences(geofences);
    console.log('[BGGeolocation] Geofences adicionados:', geofences.length);
  } catch (error) {
    console.error('[BGGeolocation] Erro ao adicionar geofences:', error);
    throw error;
  }
}

/**
 * Remove todos os geofences
 */
export async function removeAllGeofences(): Promise<void> {
  try {
    await BackgroundGeolocation.removeGeofences();
    console.log('[BGGeolocation] Todos os geofences removidos');
  } catch (error) {
    console.error('[BGGeolocation] Erro ao remover geofences:', error);
  }
}

/**
 * Remove geofences específicos
 */
export async function removeGeofencesById(identifiers: string[]): Promise<void> {
  try {
    await BackgroundGeolocation.removeGeofences(identifiers);
    console.log('[BGGeolocation] Geofences removidos:', identifiers);
  } catch (error) {
    console.error('[BGGeolocation] Erro ao remover geofences:', error);
  }
}

/**
 * Obtém geofences ativos
 */
export async function getGeofences(): Promise<GeofenceData[]> {
  try {
    const geofences = await BackgroundGeolocation.getGeofences();
    return geofences.map(g => ({
      identifier: g.identifier,
      latitude: g.latitude,
      longitude: g.longitude,
      radius: g.radius,
      notifyOnEntry: g.notifyOnEntry ?? false,
      notifyOnExit: g.notifyOnExit ?? false,
      notifyOnDwell: g.notifyOnDwell ?? false,
      loiteringDelay: g.loiteringDelay,
      extras: g.extras,
    }));
  } catch (error) {
    console.error('[BGGeolocation] Erro ao obter geofences:', error);
    return [];
  }
}

/**
 * Registra callback para receber localizações
 */
export function onLocationReceived(callback: LocationCallback): () => void {
  locationCallbacks.push(callback);
  return () => {
    locationCallbacks = locationCallbacks.filter(cb => cb !== callback);
  };
}

/**
 * Registra callback para eventos de geofence
 */
export function onGeofenceEvent(callback: GeofenceCallback): () => void {
  geofenceCallbacks.push(callback);
  return () => {
    geofenceCallbacks = geofenceCallbacks.filter(cb => cb !== callback);
  };
}

/**
 * Registra callback para mudança de movimento
 */
export function onMotionEvent(callback: MotionCallback): () => void {
  motionCallbacks.push(callback);
  return () => {
    motionCallbacks = motionCallbacks.filter(cb => cb !== callback);
  };
}

/**
 * Extrai accessToken/refreshToken da resposta do refreshUrl. O parser do SDK é
 * genérico, então a resposta pode vir em snake_case (Keycloak) ou camelCase.
 */
function extractRefreshedTokens(response: unknown): { accessToken?: string; refreshToken?: string } {
  if (!response || typeof response !== 'object') return {};
  const r = response as Record<string, unknown>;
  const accessToken = (r.access_token ?? r.accessToken) as string | undefined;
  const refreshToken = (r.refresh_token ?? r.refreshToken) as string | undefined;
  return { accessToken, refreshToken };
}

/**
 * Registra callback para quando o SDK renova o JWT em background (onAuthorization
 * com sucesso). Use para gravar os tokens novos de volta no storage do app.
 */
export function onAuthRefreshed(callback: AuthRefreshCallback): () => void {
  authRefreshCallbacks.push(callback);
  return () => {
    authRefreshCallbacks = authRefreshCallbacks.filter(cb => cb !== callback);
  };
}

/**
 * Obtém estado atual do tracking
 */
export function getTrackingState(): TrackingState {
  return { ...trackingState };
}

/**
 * Obtém estado do SDK
 */
export async function getSDKState(): Promise<State> {
  return BackgroundGeolocation.getState();
}

/**
 * Sincroniza localizações pendentes com o servidor
 */
export async function syncNow(): Promise<void> {
  try {
    await BackgroundGeolocation.sync();
    console.log('[BGGeolocation] Sincronização iniciada');
  } catch (error) {
    // O SDK recusa com "HTTPService is busy" quando já há um sync em andamento: é normal.
    if (String((error as { message?: string })?.message ?? error).includes('HTTPService is busy')) {
      if (__DEV__) console.log('[BGGeolocation] Sincronização já em andamento');
      return;
    }
    // Sem rede o sync falha e as posições continuam na fila do SDK para a próxima tentativa.
    console.warn('[BGGeolocation] Sincronização falhou:', error);
  }
}

/**
 * Obtém quantidade de localizações pendentes
 */
export async function getCount(): Promise<number> {
  try {
    return await BackgroundGeolocation.getCount();
  } catch (error) {
    console.error('[BGGeolocation] Erro ao obter count:', error);
    return 0;
  }
}

/**
 * Limpa todas as localizações pendentes
 */
export async function destroyLocations(): Promise<void> {
  try {
    await BackgroundGeolocation.destroyLocations();
    console.log('[BGGeolocation] Localizações destruídas');
  } catch (error) {
    console.error('[BGGeolocation] Erro ao destruir localizações:', error);
  }
}

/**
 * Cleanup do serviço
 */
export async function cleanupBackgroundGeolocation(): Promise<void> {
  console.log('[BGGeolocation] Fazendo cleanup...');

  // Parar o SDK nativo. Como stopOnTerminate:false, sem este stop o serviço
  // continuaria postando localizações mesmo após logout/troca de motorista.
  try {
    await BackgroundGeolocation.stop();
  } catch (error) {
    console.error('[BGGeolocation] Erro ao parar SDK no cleanup:', error);
  }

  // Remover todos os subscriptions
  subscriptions.forEach(sub => sub.remove());
  subscriptions = [];

  // Limpar callbacks
  locationCallbacks = [];
  geofenceCallbacks = [];
  motionCallbacks = [];
  authRefreshCallbacks = [];
  authorizationBlockWritten = false;

  // Resetar estado
  trackingState = {
    isInitialized: false,
    isTracking: false,
    isEnabled: false,
    driverId: null,
  };

  console.log('[BGGeolocation] Cleanup concluído');
}

// Exportar namespace para compatibilidade
export const BackgroundLocationService = {
  initialize: initializeBackgroundGeolocation,
  start: startBackgroundTracking,
  stop: stopBackgroundTracking,
  getCurrentPosition,
  getOdometer,
  resetOdometer,
  addGeofences,
  removeGeofences: removeAllGeofences,
  removeGeofencesById,
  getGeofences,
  onLocationReceived,
  onGeofenceEvent,
  onMotionEvent,
  getTrackingState,
  getSDKState,
  syncNow,
  getCount,
  destroyLocations,
  cleanup: cleanupBackgroundGeolocation,
};
