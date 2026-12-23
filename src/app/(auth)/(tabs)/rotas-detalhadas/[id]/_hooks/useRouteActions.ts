/**
 * Hook para ações na rota
 * 
 * Este hook encapsula todas as ações que podem ser executadas
 * em uma rota, como iniciar, concluir e abrir navegação.
 * 
 * @module rotas-detalhadas/hooks/useRouteActions
 */

import { useCallback, useRef, useState } from 'react'
import { Linking, Platform } from 'react-native'

import { erroDeRede, mensagemDaApi } from '@/api/apiErrorMessage'
import type { Parada } from '@/domain/agility/routing/parada.types'
import { useCompleteRouting, useStartRouting } from '@/domain/agility/routing/useCase'
import { vaiParaAFila } from '@/services/offline/runOrQueue'
import { useQueueRouteAction } from '@/services/offline/useQueueRouteAction'
import { useToastService } from '@/services/Toast/useToast'
import type { Id } from '@/types/base'

import { isPreRouteFormRequiredError } from '../_utils/preRota'

// ============================================
// TIPOS
// ============================================

/**
 * Opções de navegação disponíveis
 */
export type NavigationApp = 'waze' | 'googleMaps' | 'appleMaps'

/**
 * Dados de localização para navegação
 */
export interface NavigationLocation {
    /** Latitude do destino */
    latitude: number
    /** Longitude do destino */
    longitude: number
    /** Nome do local (opcional) */
    name?: string
    /** Endereço formatado (opcional) */
    address?: string
}

/**
 * Opções do hook useRouteActions
 */
export interface UseRouteActionsOptions {
    /** Callback executado ao iniciar a rota com sucesso */
    onRouteStarted?: () => void
    /** Callback executado ao concluir a rota com sucesso */
    onRouteCompleted?: () => void
    /** Callback executado em caso de erro ao iniciar */
    onStartError?: (error: unknown) => void
    /** Callback executado em caso de erro ao concluir */
    onCompleteError?: (error: unknown) => void
}

/**
 * Retorno do hook useRouteActions
 */
export interface UseRouteActionsResult {
    // ========================================
    // Ações
    // ========================================

    /** Inicia a rota */
    startRoute: () => void

    /** Conclui a rota */
    completeRoute: () => void

    /** Abre navegação para uma parada */
    openNavigation: (parada: Parada) => void

    /** Abre navegação com coordenadas específicas */
    openNavigationWithCoords: (location: NavigationLocation, app?: NavigationApp) => Promise<boolean>

    // ========================================
    // Estados de Loading
    // ========================================

    /** Indica se está iniciando a rota */
    isStarting: boolean

    /** Indica se está concluindo a rota */
    isCompleting: boolean

    /** Indica se alguma ação está em andamento */
    isLoading: boolean

    // ========================================
    // Estados de UI
    // ========================================

    /** Indica se o popup de confirmação de conclusão está visível */
    popupConcluirRota: boolean

    /** Define a visibilidade do popup de conclusão */
    setPopupConcluirRota: (visible: boolean) => void

    /** Indica se o popup de navegação está visível */
    navigationPopup: boolean

    /** Define a visibilidade do popup de navegação */
    setNavigationPopup: (visible: boolean) => void

    /** Parada selecionada para navegação */
    navigationStop: Parada | null

    /** Define a parada selecionada para navegação */
    setNavigationStop: (parada: Parada | null) => void
}

// ============================================
// FUNÇÕES AUXILIARES
// ============================================

/**
 * Abre o aplicativo de navegação com as coordenadas fornecidas
 * 
 * @param location - Dados de localização
 * @param app - Aplicativo de navegação a ser usado
 * @returns true se conseguiu abrir, false caso contrário
 */
async function openNavigationApp(
    location: NavigationLocation,
    app: NavigationApp
): Promise<boolean> {
    const { latitude, longitude, name } = location
    const latLng = `${latitude},${longitude}`
    let url: string | null = null

    switch (app) {
        case 'waze':
            url = `waze://?ll=${latLng}&navigate=yes`
            // Fallback para web se o app não estiver instalado
            if (!(await Linking.canOpenURL(url))) {
                url = `https://waze.com/ul?ll=${latLng}&navigate=yes`
            }
            break

        case 'googleMaps':
            url = Platform.OS === 'ios'
                ? `comgooglemaps://?q=${latLng}`
                : `https://www.google.com/maps/search/?api=1&query=${latLng}`
            break

        case 'appleMaps':
            const label = name ? `(${name})` : ''
            url = `maps://?q=${latLng}${label}`
            break
    }

    if (url) {
        try {
            await Linking.openURL(url)
            return true
        } catch (error) {
            console.error('[useRouteActions] Erro ao abrir navegação:', error)
            return false
        }
    }

    return false
}

// ============================================
// HOOK PRINCIPAL
// ============================================

/**
 * Hook para ações na rota
 * 
 * @param rotaId - ID da rota
 * @param options - Opções de configuração do hook
 * @returns Objeto com ações e estados de loading
 * 
 * @example
 * ```tsx
 * const { 
 *   startRoute, 
 *   completeRoute, 
 *   openNavigation,
 *   isStarting,
 *   isCompleting,
 *   popupConcluirRota,
 *   setPopupConcluirRota
 * } = useRouteActions('rota-123', {
 *   onRouteCompleted: () => router.back()
 * })
 * 
 * // Iniciar rota
 * <Button title="Iniciar" onPress={startRoute} loading={isStarting} />
 * 
 * // Abrir modal de conclusão
 * <Button title="Concluir" onPress={() => setPopupConcluirRota(true)} />
 * ```
 */
export function useRouteActions(
    rotaId: Id,
    options: UseRouteActionsOptions = {}
): UseRouteActionsResult {
    const {
        onRouteStarted,
        onRouteCompleted,
        onStartError,
        onCompleteError,
    } = options
    const { showToast } = useToastService();
    const queueRouteAction = useQueueRouteAction()

    // ========================================
    // ESTADOS DE UI
    // ========================================

    const [popupConcluirRota, setPopupConcluirRota] = useState(false)
    const [navigationPopup, setNavigationPopup] = useState(false)
    const [navigationStop, setNavigationStop] = useState<Parada | null>(null)
    // A hora do toque em iniciar/concluir: se a chamada cair por rede (até 60 s depois), é a hora do fato na fila.
    const toqueInicio = useRef<string | undefined>(undefined)
    const toqueConclusao = useRef<string | undefined>(undefined)

    // ========================================
    // MUTATIONS
    // ========================================

    // Sem rede (ou a chamada caiu por rede): início e conclusão vão para a fila com o corpo do endpoint online
    // (nenhum) e a tela segue como em sucesso; a projeção local já mostra a rota em andamento/concluída.
    const enfileirarInicio = useCallback(async () => {
        try {
            await queueRouteAction({ kind: 'ROUTING_START', routingId: rotaId, payload: {}, occurredAt: toqueInicio.current })
        } catch (error) {
            showToast({ message: mensagemDaApi(error, 'Não foi possível iniciar a rota. Tente novamente.'), type: 'error' })
            onStartError?.(error)
            return
        }
        onRouteStarted?.()
    }, [queueRouteAction, rotaId, showToast, onStartError, onRouteStarted])

    const enfileirarConclusao = useCallback(async () => {
        try {
            await queueRouteAction({ kind: 'ROUTING_COMPLETE', routingId: rotaId, payload: {}, occurredAt: toqueConclusao.current })
        } catch (error) {
            // Fecha o popup: aberto, ele cobre o toast e o motorista não lê o motivo.
            setPopupConcluirRota(false)
            showToast({ message: mensagemDaApi(error, 'Não foi possível concluir a rota. Tente novamente.'), type: 'error' })
            onCompleteError?.(error)
            return
        }
        setPopupConcluirRota(false)
        onRouteCompleted?.()
    }, [queueRouteAction, rotaId, showToast, onCompleteError, onRouteCompleted])

    // Mutation para iniciar rota
    const {
        isLoading: isStarting,
        startRouting,
    } = useStartRouting({
        onSuccess: () => {
            onRouteStarted?.()
        },
        onError: (error) => {
            if (erroDeRede(error)) {
                void enfileirarInicio()
                return
            }
            console.error('[useRouteActions] Erro ao iniciar rota:', error)
            // Pré-rota pendente (F2 item 14) não é falha: quem chama abre o formulário.
            if (!isPreRouteFormRequiredError(error)) {
                showToast({ message: 'Não foi possível iniciar a rota. Tente novamente.', type: 'error' })
            }
            onStartError?.(error)
        },
    })

    // Mutation para concluir rota
    const {
        isLoading: isCompleting,
        completeRouting,
    } = useCompleteRouting({
        onSuccess: () => {
            setPopupConcluirRota(false)
            onRouteCompleted?.()
        },
        onError: (error) => {
            if (erroDeRede(error)) {
                void enfileirarConclusao()
                return
            }
            console.error('[useRouteActions] Erro ao concluir rota:', error)
            // A recusa diz o que fazer (ex.: 409 "Finalize as paradas da rota antes de concluí-la."); o genérico é só sem texto.
            // Fecha o popup antes: aberto, ele cobre o toast e o motorista só vê o pedido de concluir de novo.
            setPopupConcluirRota(false)
            showToast({ message: mensagemDaApi(error, 'Não foi possível concluir a rota. Tente novamente.'), type: 'error' })
            onCompleteError?.(error)
        },
    })

    // ========================================
    // AÇÕES
    // ========================================

    /**
     * Inicia a rota
     */
    const startRoute = useCallback(() => {
        if (!rotaId) {
            console.error('[useRouteActions] rotaId não fornecido')
            return
        }
        toqueInicio.current = new Date().toISOString()
        if (vaiParaAFila(rotaId)) {
            void enfileirarInicio()
            return
        }
        startRouting(rotaId)
    }, [rotaId, startRouting, enfileirarInicio])

    /**
     * Conclui a rota
     */
    const completeRoute = useCallback(() => {
        if (!rotaId) {
            console.error('[useRouteActions] rotaId não fornecido')
            return
        }
        toqueConclusao.current = new Date().toISOString()
        if (vaiParaAFila(rotaId)) {
            void enfileirarConclusao()
            return
        }
        completeRouting(rotaId)
    }, [rotaId, completeRouting, enfileirarConclusao])

    /**
     * Abre navegação para uma parada
     * Mostra o popup de seleção de app de navegação
     */
    const openNavigation = useCallback((parada: Parada) => {
        setNavigationStop(parada)
        setNavigationPopup(true)
    }, [])

    /**
     * Abre navegação com coordenadas específicas
     * Pode ser usado diretamente sem mostrar o popup
     */
    const openNavigationWithCoords = useCallback(
        async (location: NavigationLocation, app: NavigationApp = 'googleMaps'): Promise<boolean> => {
            return openNavigationApp(location, app)
        },
        []
    )

    // ========================================
    // RETORNO
    // ========================================

    return {
        // Ações
        startRoute,
        completeRoute,
        openNavigation,
        openNavigationWithCoords,

        // Estados de loading
        isStarting,
        isCompleting,
        isLoading: isStarting || isCompleting,

        // Estados de UI
        popupConcluirRota,
        setPopupConcluirRota,
        navigationPopup,
        setNavigationPopup,
        navigationStop,
        setNavigationStop,
    }
}
