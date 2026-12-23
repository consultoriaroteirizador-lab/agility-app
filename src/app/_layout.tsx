
import React, { ReactNode, useEffect, useRef, useState } from 'react';

import { ThemeProvider } from '@shopify/restyle';
import {
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query'
import { Slot, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Provider as PaperProvider } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ActivityIndicator, Box } from '@/components';
import { ModalError } from '@/components/ModalError/ModalError';
import { Toast } from '@/components/Toast/Toast';
import { useCheckVersion } from '@/domain/mobileVersion/useCase';
import { useLoadFonts, useInvalidQueryLogout } from '@/hooks';
import { goHomeScreen, goLoginScreen, goRegisterAllowsBiometricScreen, goUpdateVersionScreen } from '@/routes/routesService';
import { NotificationProvider, useAuthCredentialsService } from '@/services';
import { canUseBiometricToken } from '@/services/authCredentials/biometricToken';
import { AuthCredentialsProvider } from '@/services/authCredentials/Providers/AuthCredentialsProvider';
import { setupOnlineManager } from '@/services/network/onlineManagerSetup';
import { tentarDeNovoSeCaiuARede } from '@/services/network/queryRetry';
import { PersistedQueryGate } from '@/services/offline/PersistedQueryGate';
import { usePersistedCacheLifecycle } from '@/services/offline/usePersistedCacheLifecycle';
import { useOutboxOwner } from '@/services/outbox';
import { TenantProvider } from '@/services/tenantStorage/Providers/TenantProvider';
import { theme } from '@/theme';

setupOnlineManager();


export function InitialLayout() {
  const { isLoading: isLoadingAuthStart, authCredentials, userCredentialsCurrent } = useAuthCredentialsService();
  const { checkVersion } = useCheckVersion();
  const [forceUpdate, setForceUpdate] = useState(false);
  const [needsUpdate, setNeedsUpdate] = useState(false);
  const clearQueryCache = useInvalidQueryLogout();
  // O cache da rota gravado no aparelho só sai no logout ou quando entra outro dono; o boot com a sessão salva
  // (null → as mesmas credenciais) o mantém para a restauração.
  const owner = useOutboxOwner();
  usePersistedCacheLifecycle(!!authCredentials, owner);

  // Rastrear se já fez a navegação inicial
  const hasDoneInitialNavigation = useRef(false);
  // Os tipos de rota gerados tipam a raiz como tupla de 1 elemento; aqui só se compara texto.
  const segments: readonly string[] = useSegments();
  const jaEstaNasAbas = segments[0] === '(auth)' && segments[1] === '(tabs)';
  // Rastrear o estado anterior de authCredentials (para navegação)
  const prevAuthCredentialsRef = useRef<typeof authCredentials>(undefined);
  // Rastrear o estado anterior de authCredentials (para logout/cache clearing)
  const prevAuthForLogoutRef = useRef<typeof authCredentials>(undefined);
  const bootDeAuthConcluidoRef = useRef(false);

  // Atualizar estados de versão baseado na resposta do checkVersion
  useEffect(() => {
    if (checkVersion?.forceUpdate) {
      setForceUpdate(true);
    } else if (checkVersion?.needsUpdate) {
      setNeedsUpdate(true);
    }
  }, [checkVersion]);

  // Limpar o cache do React Query (em memória) nas TRANSIÇÕES de auth (logout E login).
  // (Storage é limpo dentro de removeCredentials no AuthCredentialsProvider)
  //
  // Por que também no LOGIN: sem fechar o app, a Home pode continuar montada.
  // Durante o logout o token é removido e a query de rotas (active observer)
  // refetcha sem Authorization -> 401 -> fica em estado de erro/vazio no cache.
  // No re-login o token volta, mas nada força o refetch dessa query travada
  // (staleTime de 5min), então a lista de rotas não carregava até fechar e
  // reabrir o app (que cria um QueryClient novo). Limpar no login força a busca
  // fresh com o token novo.
  //
  // Hidratar a credencial do armazenamento na abertura NÃO é login: o QueryClient acabou de nascer.
  // Limpar ali destruía (e cancelava em silêncio) as buscas da tela aberta por link direto, que
  // monta no mesmo commit em que o boot termina: a resposta chegava e a tela ficava em "Carregando rota...".
  useEffect(() => {
    if (!bootDeAuthConcluidoRef.current) {
      if (!isLoadingAuthStart) bootDeAuthConcluidoRef.current = true;
      prevAuthForLogoutRef.current = authCredentials;
      return;
    }
    const hadCredentials = prevAuthForLogoutRef.current !== null && prevAuthForLogoutRef.current !== undefined;
    const hasCredentials = authCredentials !== null;

    const isLogout = hadCredentials && !hasCredentials;
    const isLogin = !hadCredentials && hasCredentials;

    if (isLogout || isLogin) {
      clearQueryCache();
      if (__DEV__) console.log(`[Auth] Cache do React Query limpo (${isLogout ? 'logout' : 'login'})`);
    }

    prevAuthForLogoutRef.current = authCredentials;
  }, [authCredentials, clearQueryCache, isLoadingAuthStart]);

  useEffect(() => {
    // Não fazer nada enquanto está carregando
    if (isLoadingAuthStart) return;

    const handleRouting = () => {
      // Detectar mudança de estado: login (null -> credentials) ou logout (credentials -> null)
      const hadCredentials = prevAuthCredentialsRef.current !== null && prevAuthCredentialsRef.current !== undefined;
      const hasCredentials = authCredentials !== null;

      // Se já fez navegação inicial E não houve mudança de estado de auth, não fazer nada
      if (hasDoneInitialNavigation.current && hadCredentials === hasCredentials) {
        return;
      }

      if (forceUpdate) {
        goUpdateVersionScreen()
        return
      }
      else if (needsUpdate) {
        goUpdateVersionScreen()
        return
      } else if (authCredentials) {
        // Pergunta da biometria: a conta ainda não decidiu (ou é o primeiro login) E o aparelho tem biometria forte
        // cadastrada (a mesma checagem do login pela digital; na web dá false). Sem ela nada é gravado na conta: se o
        // motorista cadastrar a digital depois, a pergunta aparece no próximo login. A checagem é síncrona, então
        // nenhuma tela aparece e troca no meio.
        const aindaNaoDecidiu = !userCredentialsCurrent || userCredentialsCurrent.allowsBiometrics === undefined;
        if (aindaNaoDecidiu && canUseBiometricToken()) {
          goRegisterAllowsBiometricScreen()
        } else if (!jaEstaNasAbas) {
          // Aberto já numa tela das abas (link direto, notificação): ficar nela. O replace para a
          // home trocava a tela pedida pela lista de rotas.
          goHomeScreen()
        }
      } else {
        goLoginScreen()
      }

      // Marcar que já fez navegação
      hasDoneInitialNavigation.current = true;
    };

    handleRouting();

    // Atualizar ref após navegação
    prevAuthCredentialsRef.current = authCredentials;
  }, [authCredentials, isLoadingAuthStart, forceUpdate, needsUpdate, userCredentialsCurrent, jaEstaNasAbas]);

  if (isLoadingAuthStart) {
    return <Box flex={1} alignItems='center' justifyContent='center'><ActivityIndicator /></Box>;
  }
  // O cache da rota só é gravado/lido com sessão (dono conhecido) e depois do boot da auth.
  return (
    <PersistedQueryGate>
      <Slot />
    </PersistedQueryGate>
  );
}

export default function LayoutRoot() {
  const { fontsLoaded } = useLoadFonts();

  if (!fontsLoaded) {
    return null;
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.grayTopoHomeScreen }}>
      <AppProviders>
        <InitialLayout />
      </AppProviders>
    </SafeAreaView>
  );
}


interface AppProvidersProps {
  children: ReactNode;
}
export function AppProviders({ children }: AppProvidersProps) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        // Busca que cai por rede tenta de novo: sem rede ela pausa com o dado na tela em vez de virar erro.
        retry: tentarDeNovoSeCaiuARede,
        staleTime: 1000 * 60 * 5,
        refetchOnWindowFocus: false,
      },
      mutations: {
        retry: false,
        // Sem rede a mutation falha na hora (a Parte 1 usa o erro para enfileirar), não fica pausada.
        networkMode: 'always',
      },
    },
  }));

  return (
    <AuthCredentialsProvider>
      <TenantProvider>
        <QueryClientProvider client={queryClient}>
          <NotificationProvider>
            <ThemeProvider theme={theme}>
              <PaperProvider>
                <GestureHandlerRootView style={{ flex: 1 }}>
                  <StatusBar style="light" />

                  {children}

                  <ModalError />
                  <Toast />
                </GestureHandlerRootView>
              </PaperProvider>
            </ThemeProvider>
          </NotificationProvider>
        </QueryClientProvider>
      </TenantProvider>
    </AuthCredentialsProvider>
  );
}
