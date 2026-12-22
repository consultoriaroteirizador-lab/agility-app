import { router, Href } from "expo-router";

import type { DestinoNotificacao } from "@/domain/agility/notification/notificationTarget";

/**
 * Link de notificação cai numa tela dentro da pilha de uma aba (Menu, Suporte, Ofertas). Sem
 * `withAnchor`, a pilha nasce só com essa tela: o voltar sai da aba e a aba fica presa nela até
 * recarregar o app. Com ela, entra a home da pilha por baixo (`unstable_settings.anchor`).
 */
const COM_ANCORA = { withAnchor: true } as const;

/**
 * Abre a conversa de suporte. Aceita `id` ou `chatId` porque o push de mensagem antigo
 * mandava `chatId` — sem isso, uma notificação já em trânsito cairia numa rota sem param.
 * Sem nenhum dos dois, cai na lista de conversas em vez de abrir uma tela quebrada.
 */
function goToSupportChat(params?: any) {
    const chatId = params?.id ?? params?.chatId;

    if (!chatId) {
        router.navigate('/(auth)/(tabs)/menu/suporte' as Href, COM_ANCORA);
        return;
    }

    router.navigate({
        pathname: '/(auth)/(tabs)/menu/suporte/[id]' as any,
        params: { ...params, id: chatId },
    }, COM_ANCORA);
}

/**
 * Nome de rota (campo `route` do push, ou `nomeada` da central de notificações) → tela.
 * Só destinos que existem neste app: um nome fora do mapa cai em `navigateToNotificationRoute`,
 * que tenta o caminho direto.
 */
export const notificationRoutes: Record<string, (params?: any) => void> = {
    // Home
    home: () => router.replace('/(auth)/(tabs)' as Href),

    // Ofertas (oferta de rota em tempo real)
    ofertas: (params?: any) => params?.id
        ? router.navigate({ pathname: '/(auth)/(tabs)/ofertas/[id]' as any, params }, COM_ANCORA)
        : router.navigate('/(auth)/(tabs)/ofertas' as any, COM_ANCORA),

    // Menu
    menu: () => router.navigate('/(auth)/(tabs)/menu' as Href),
    // Carteira: push da troca de chave PIX (F3), que não traz `route` do back.
    carteira: () => router.navigate('/(auth)/(tabs)/menu/carteira' as Href, COM_ANCORA),
    // Reembolso de abastecimento (push SYSTEM_ALERT com route 'abastecimentos').
    abastecimentos: () => router.navigate('/(auth)/(tabs)/menu/abastecimento/historico' as Href, COM_ANCORA),
    // Nome antigo de push de mensagem: a tela `menu/chat` foi removida, e este handler
    // só sobrevive para pushes ainda em trânsito. Leva sempre à conversa de suporte.
    chat: (params?: any) => goToSupportChat(params),
    // Chat de suporte (abre a conversa específica via param `id` = chatId)
    suporte: (params?: any) => goToSupportChat(params),

    // Auth
    registerAllowsBiometric: () => router.replace('/(auth)/RegisterAllowsBiometricScreen' as Href),

    // Public
    login: () => router.replace('/(public)/LoginScreen' as Href),
};

/**
 * Abre o destino de uma notificação da central (aba Notificações e banner in-app).
 * `caminho` vai direto pelo expo-router; `nomeada` passa pelo mapa acima.
 */
export function abrirDestinoDaNotificacao(destino: DestinoNotificacao | null) {
    if (!destino) return;
    if (destino.tipo === 'caminho') {
        router.push(destino.caminho as Href, COM_ANCORA);
        return;
    }
    navigateToNotificationRoute(destino.rota, destino.params);
}

export function navigateToNotificationRoute(
    route: string,
    params?: Record<string, any>
) {
    const navigationFn = notificationRoutes[route];

    if (navigationFn) {
        console.log(`Navegando para rota mapeada: ${route}`);
        navigationFn(params);
    } else {
        // Se não encontrar a rota no mapeamento, tenta navegar diretamente
        console.warn(`⚠️ Rota não mapeada: ${route}. Tentando navegação direta...`);
        try {
            if (params) {
                router.navigate({ pathname: route as any, params });
            } else {
                router.navigate(route as any);
            }
        } catch (err) {
            console.error(`Erro ao navegar para: ${route}`, err);
        }
    }
}
