import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { onlineManager, useIsRestoring, useQueryClient } from '@tanstack/react-query';
import { useFocusEffect, useRouter } from 'expo-router';

import { useFindOneDriver, useUpdateDriver } from '@/domain/agility/driver/useCase';
import { RoutingStatus } from '@/domain/agility/routing/dto/types';
import { useFindMyActiveRoutings } from '@/domain/agility/routing/useCase';
import { KEY_DRIVER } from '@/domain/queryKeys';
import { useAuthCredentialsService } from '@/services';
import { resolveDisplayedAvailability } from '@/services/location/trackingGate';
import { prefetchRoutesOfTheDay } from '@/services/offline/prefetchRoutesOfTheDay';
import { useOutboxOwner } from '@/services/outbox/useOutboxSync';

import { sortRoutesForDriver } from '../utils/routeOrder';

import { useRoutesModals } from './useRoutesModals';

function useDriverAvailability() {
    const { userAuth } = useAuthCredentialsService();
    const driverId = userAuth?.driverId || null;
    const queryClient = useQueryClient();

    // Fonte da verdade: o servidor. Persiste a disponibilidade entre aberturas.
    const { driver } = useFindOneDriver(driverId);
    const serverAvailable = driver?.isAvailable ?? false;

    // Valor pedido enquanto o PATCH está em voo (otimismo). null = sem pendência.
    const [pendingValue, setPendingValue] = useState<boolean | null>(null);
    const isAvailable = resolveDisplayedAvailability(serverAvailable, pendingValue);

    const { updateDriver, isLoading: isUpdatingAvailability } = useUpdateDriver({
        onSuccess: (data) => {
            if (driverId && data?.result) {
                queryClient.setQueryData([KEY_DRIVER, driverId], data);
            }
        },
        onError: (error) => {
            setPendingValue(null); // reverte pro valor do servidor
            console.error('[useDriverAvailability] Error updating availability:', error);
        },
    });

    // Limpa o otimismo quando o servidor já reflete o valor pedido (sem flicker).
    useEffect(() => {
        if (pendingValue !== null && serverAvailable === pendingValue) {
            setPendingValue(null);
        }
    }, [serverAvailable, pendingValue]);

    const toggleAvailability = useCallback(
        async (newValue: boolean) => {
            if (!driverId || isUpdatingAvailability) return false;

            setPendingValue(newValue); // otimista
            updateDriver({
                id: driverId,
                payload: { isAvailable: newValue },
            });

            return true;
        },
        [driverId, isUpdatingAvailability, updateDriver]
    );

    return {
        driverId,
        isAvailable,
        isUpdatingAvailability,
        toggleAvailability,
    };
}

function useRoutesList() {
    const { routings, response, dataUpdatedAt, isLoading: isLoadingQuery, isError: falhouABusca, refetch } = useFindMyActiveRoutings();
    // Uma atualização que falha não apaga a lista que já está na tela (ex.: a rede caiu com a busca no ar).
    const isError = falhouABusca && !response;
    // Restaurando o cache do disco a query fica parada (sem busca, sem dado): sem isto a tela mostra "sem rotas".
    const isRestoring = useIsRestoring();
    const isLoading = isLoadingQuery || isRestoring;
    const [refreshing, setRefreshing] = useState(false);

    // A cada busca da lista que dá certo (abrir o app, voltar ao foco, rede voltando, puxar para atualizar), guarda
    // no aparelho as rotas do dia sem o motorista abrir cada uma: termina uma rota sem sinal e ainda abre a próxima.
    const queryClient = useQueryClient();
    const owner = useOutboxOwner();
    useEffect(() => {
        if (isRestoring || !dataUpdatedAt) return;
        void prefetchRoutesOfTheDay(queryClient, routings, { owner }).catch(() => undefined);
    }, [queryClient, routings, dataUpdatedAt, isRestoring, owner]);

    // A ordem mora em `sortRoutesForDriver` (função pura, testada): rota em
    // andamento no topo e o resto pelo início previsto, do mais próximo para o
    // mais distante. Aqui sobra só o filtro de status.
    const filteredRoutes = useMemo(
        () =>
            sortRoutesForDriver(
                routings.filter(
                    (r) =>
                        r.status === RoutingStatus.ASSIGNED ||
                        r.status === RoutingStatus.IN_PROGRESS
                )
            ),
        [routings]
    );

    const onRefresh = useCallback(async () => {
        setRefreshing(true);
        try {
            // Sem rede o refetch fica pausado até a conexão voltar: esperar por ele prenderia o spinner.
            if (onlineManager.isOnline()) await refetch();
        } finally {
            setRefreshing(false);
        }
    }, [refetch]);

    // Atualiza a lista toda vez que a Home volta ao foco: voltar de uma rota,
    // trocar de aba, ou tocar no push de rota nova e cair aqui. O `staleTime` de
    // 5min do QueryClient (src/app/_layout.tsx) segurava o snapshot antigo, e o
    // único jeito de forçar era o pull-to-refresh — gesto que muito motorista
    // não conhece. Sem `setRefreshing`: é busca de fundo, a lista atual fica na
    // tela até a nova chegar.
    //
    // O PRIMEIRO foco é pulado de propósito — a própria query já busca ao
    // montar, e refetchar ali seria uma segunda requisição no mesmo instante.
    const hasFocusedOnce = useRef(false);
    useFocusEffect(
        useCallback(() => {
            if (!hasFocusedOnce.current) {
                hasFocusedOnce.current = true;
                return;
            }
            refetch();
        }, [refetch])
    );

    return {
        routes: filteredRoutes,
        isLoading,
        isError,
        refreshing,
        onRefresh,
        refetch,
    };
}

export function useRoutesScreen() {
    const router = useRouter();

    const {
        driverId,
        isAvailable,
        isUpdatingAvailability,
        toggleAvailability,
    } = useDriverAvailability();

    const { routes, isLoading, isError, refreshing, onRefresh } = useRoutesList();

    const { unavailablePopup, openRoute, closeUnavailablePopup } = useRoutesModals(isAvailable);

    // O toggle atualiza a disponibilidade para leilão. Isso também
    // liga/desliga o rastreamento (via shouldTrack no LocationTrackingProvider,
    // que combina disponibilidade + rota IN_PROGRESS) — marcar-se indisponível
    // não para o tracking de uma rota em andamento, mas fora de rota o
    // rastreamento agora acompanha o toggle.
    const handleToggleAvailability = useCallback(async () => {
        if (!driverId || isUpdatingAvailability) return;

        const newAvailability = !isAvailable;

        await toggleAvailability(newAvailability);
    }, [driverId, isAvailable, isUpdatingAvailability, toggleAvailability]);

    const navigateToRoute = useCallback(
        (routeId: string) => {
            router.push(`/(auth)/(tabs)/rotas-detalhadas/${routeId}`);
        },
        [router]
    );

    return {
        driverId,
        isAvailable,
        isLoading,
        isError,
        routes,
        isUpdatingAvailability,
        refreshing,

        unavailablePopup,

        handleToggleAvailability,
        openRoute,
        closeUnavailablePopup,
        navigateToRoute,
        onRefresh,
    };
}
