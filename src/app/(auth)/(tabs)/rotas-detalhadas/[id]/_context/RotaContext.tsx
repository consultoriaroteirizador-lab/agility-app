/**
 * Context React para a tela de Detalhes da Rota
 * 
 * Este Context agrega todos os hooks e fornece dados/ações
 * para os componentes filhos da tela de detalhes da rota.
 * 
 * @module rotas-detalhadas/context
 */

import {
    createContext,
    useContext,
    ReactNode,
    useMemo,
    useCallback,
} from 'react'

import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'

import { ServiceFlowTheme } from '@/components'
import type { RoutingResponse } from '@/domain/agility/routing/dto'
import type { Parada, RotaStatus, RotaTabType } from '@/domain/agility/routing/parada.types'
import type { ParadaCountResult } from '@/domain/agility/routing/routeCalculations'
import { useFindMyActiveRoutings } from '@/domain/agility/routing/useCase'
import { KEY_ROUTINGS } from '@/domain/queryKeys'
import { useToastService } from '@/services/Toast/useToast'

import { isFieldServiceRoute } from '../../../_rotas/utils/routeKind'
import {
    useRouteDetails,
    useRouteActions,
    useParadaNavigation,
    useRouteLiveSync,
} from '../_hooks'
import type { Rota } from '../_types/rota.types'
import type { DevolucaoRow, InsucessoRow } from '../_utils'
import { decidirInicio, isPreRouteFormRequiredError, preRotaHref, temOutraEmAndamento } from '../_utils/preRota'

// ============================================
// TIPOS
// ============================================

export type { ParadaCountResult }

/**
 * Interface do Context da Rota
 * 
 * Define todos os dados e funções disponíveis
 * através do RotaContext para os componentes filhos.
 */
export interface RotaContextType {
    // ========================================
    // Dados da Rota
    // ========================================

    /** ID da rota atual */
    rotaId: string

    /** Dados brutos da rota vindos do backend */
    routing: RoutingResponse | null

    /** Objeto com dados agregados da rota */
    rota: Rota | null

    /** Lista de paradas formatadas */
    paradas: Parada[]

    // ========================================
    // Estados de Loading
    // ========================================

    /** Indica se está carregando dados iniciais */
    loading: boolean

    /** Indica se houve erro na busca */
    error: boolean

    /** Indica se está iniciando a rota */
    isStarting: boolean

    /** Indica se está concluindo a rota */
    isCompleting: boolean

    // ========================================
    // Status e Progresso
    // ========================================

    /** Porcentagem de progresso da rota (0-100) */
    progress: number

    /** Status calculado da rota */
    status: RotaStatus

    /** Contagem de paradas por status */
    contagem: ParadaCountResult

    // ========================================
    // Paradas Derivadas
    // ========================================

    /** Próxima parada a ser realizada */
    proximaParada: Parada | null

    /** Outras paradas pendentes ou em andamento */
    outrasParadas: Parada[]

    /** Paradas concluídas com sucesso */
    paradasConcluidasSucesso: Parada[]

    /** Paradas concluídas com insucesso (só as que ficaram na rota) */
    paradasConcluidasInsucesso: Parada[]

    /** Lista unificada de insucesso (ao vivo + ledger de não-entregues) */
    insucessoRows: InsucessoRow[]

    /** O que falta devolver ao CD nesta rota (tentativas pendentes) */
    devolucaoRows: DevolucaoRow[]

    // ========================================
    // Estados de UI
    // ========================================

    /** Indica se não há paradas em andamento */
    nenhumAndamento: boolean

    /** Indica se há múltiplas paradas em andamento (aviso) */
    temMultiplasEmAndamento: boolean

    /** O motorista já tem OUTRA rota em andamento: "Iniciar Rota" desabilitado */
    outraRotaEmAndamento: boolean

    /** Tab ativa atual */
    aba: RotaTabType

    /** Função para alterar a tab ativa */
    setAba: (aba: RotaTabType) => void

    // ========================================
    // Popups
    // ========================================

    /** Indica se o popup de concluir rota está visível */
    popupConcluirRota: boolean

    /** Define a visibilidade do popup de conclusão */
    setPopupConcluirRota: (visible: boolean) => void

    /** Indica se o popup de navegação está visível */
    popupNavegacao: boolean

    /** Define a visibilidade do popup de navegação */
    setPopupNavegacao: (visible: boolean) => void

    /** Parada selecionada para navegação */
    paradaNavegacao: Parada | null

    // ========================================
    // Ações
    // ========================================

    /** Função para recarregar os dados */
    refresh: () => void

    /** Inicia a rota */
    iniciarRota: () => void

    /** Conclui a rota */
    concluirRota: () => void

    /** Abre navegação para uma parada */
    abrirNavegacao: (parada: Parada) => void

    /** Navega para a tela de detalhes de uma parada */
    navegarParaParada: (parada: Parada) => void
}

// ============================================
// CONTEXT
// ============================================

/**
 * Context da Rota
 * 
 * Inicializado com null para detectar uso fora do Provider
 */
const RotaContext = createContext<RotaContextType | null>(null)

// ============================================
// PROVIDER
// ============================================

/**
 * Props do RotaProvider
 */
export interface RotaProviderProps {
    /** Componentes filhos que terão acesso ao Context */
    children: ReactNode

    /** ID da rota a ser gerenciada */
    routeId: string
}

/**
 * Provider da Rota
 * 
 * Agrega todos os hooks e fornece dados/ações para os componentes filhos.
 * 
 * @param props - Props do provider
 * @returns Provider component com os valores do context
 * 
 * @example
 * ```tsx
 * // No componente de tela
 * export default function RotaDetalhesScreen() {
 *   const { id } = useLocalSearchParams<{ id: string }>()
 *   
 *   return (
 *     <RotaProvider routeId={id}>
 *       <RotaHeader />
 *       <RotaContent />
 *       <RotaFooter />
 *     </RotaProvider>
 *   )
 * }
 * ```
 */
export function RotaProvider({ children, routeId }: RotaProviderProps) {
    // ========================================
    // HOOKS
    // ========================================

    const router = useRouter()
    const queryClient = useQueryClient()

    // Hook de detalhes da rota (busca de dados)
    const {
        routing,
        rota,
        paradas,
        loading,
        error,
        progress,
        status,
        contagem,
        refresh,
        proximaParada,
        outrasParadas,
        paradasConcluidasSucesso,
        paradasConcluidasInsucesso,
        insucessoRows,
        devolucaoRows,
        nenhumAndamento,
        temMultiplasEmAndamento,
    } = useRouteDetails(routeId)

    // Sincronização ao vivo: re-projeção de ETA por atraso / replan chegam via
    // socket (/monitoring) e invalidam as queries — a tela reflete sem refresh.
    useRouteLiveSync(routeId)

    // Hook de ações da rota (iniciar, concluir, navegar)
    const {
        startRoute: iniciarRotaBase,
        completeRoute: concluirRota,
        openNavigation: abrirNavegacao,
        isStarting,
        isCompleting,
        popupConcluirRota,
        setPopupConcluirRota,
        navigationPopup,
        setNavigationPopup,
        navigationStop,
    } = useRouteActions(routeId, {
        // F2 item 14: o backend recusou o início com o pré-rota pendente (o cache achava que não).
        onStartError: (error) => {
            if (isPreRouteFormRequiredError(error)) router.push(preRotaHref(routeId))
        },
        onRouteCompleted: async () => {
            console.log('[RotaContext] Rota concluída com sucesso')
            // Invalidar queries de rotas para recarregar a lista na tela principal. Sem esperar: sem rede
            // (conclusão na fila) o refetch pausa e a promessa só voltaria com a rede, travando a saída.
            void queryClient.invalidateQueries({ queryKey: [KEY_ROUTINGS] })
            router.replace('/(auth)/(tabs)')
        },
    })

    // Hook de navegação entre paradas
    const {
        navigateToStop,
    } = useParadaNavigation(routeId)

    const { showToast } = useToastService()

    // Trava: só permite abrir a parada quando a rota está INICIALIZADA (IN_PROGRESS).
    // A tela de paradas pode ser aberta por outros caminhos (notificação, lista de
    // rotas) com a rota ainda ASSIGNED — nesse caso o clique é bloqueado e o motorista
    // é orientado a iniciar a rota (o CTA "Iniciar Rota" aparece via RouteActions).
    const navegarParaParada = useCallback(
        (parada: Parada) => {
            // Permite abrir a parada quando a rota está EM ANDAMENTO (IN_PROGRESS)
            // OU quando está FINALIZADA (COMPLETED/CANCELLED) — nesse caso o
            // orquestrador da parada renderiza a tela read-only (EtapaConcluida).
            //   - ASSIGNED/pré-start → orienta a iniciar a rota (toast)
            //   - pendente/broadcasting → bloqueado sem feedback
            const canNavigate =
                routing?.isInProgress === true ||
                routing?.isCompleted === true ||
                routing?.isCancelled === true
            if (!canNavigate) {
                if (routing?.isAssigned === true) {
                    showToast({
                        message: 'Inicie a rota para acessar as paradas.',
                        type: 'error',
                    })
                }
                return
            }
            navigateToStop(parada)
        },
        [
            routing?.isInProgress,
            routing?.isCompleted,
            routing?.isCancelled,
            routing?.isAssigned,
            navigateToStop,
            showToast,
        ],
    )

    // Trava de iniciar rota: mesma regra da home — não pode iniciar uma segunda rota
    // enquanto houver OUTRA já em andamento (IN_PROGRESS). Esta tela é acessível por
    // notificação/lista, então o botão "Iniciar Rota" também precisa dessa validação.
    const { routings } = useFindMyActiveRoutings()
    const outraRotaEmAndamento = temOutraEmAndamento(routeId, routings)
    // F2 item 14: com o formulário pré-rota pendente, abre o formulário em vez de iniciar.
    const iniciarRota = useCallback(() => {
        const decisao = decidirInicio({ routeId, routings, preRouteForm: routing?.preRouteForm })
        if (decisao === 'OUTRA_EM_ANDAMENTO') {
            showToast({
                message: 'Você já tem uma rota em andamento. Conclua-a antes de iniciar outra.',
                type: 'error',
            })
            return
        }
        if (decisao === 'PRE_ROTA') {
            router.push(preRotaHref(routeId))
            return
        }
        iniciarRotaBase()
    }, [routings, routeId, routing?.preRouteForm, router, iniciarRotaBase, showToast])

    // ========================================
    // VALOR DO CONTEXT
    // ========================================

    /**
     * Valor memoizado do Context
     * 
     * Inclui todos os dados e ações disponíveis para os componentes filhos
     */
    const value = useMemo<RotaContextType>(() => ({
        // Dados da rota
        rotaId: routeId,
        routing,
        rota,
        paradas,

        // Estados de loading
        loading,
        error,
        isStarting,
        isCompleting,

        // Status e progresso
        progress,
        status,
        contagem,

        // Paradas derivadas
        proximaParada,
        outrasParadas,
        paradasConcluidasSucesso,
        paradasConcluidasInsucesso,
        insucessoRows,
        devolucaoRows,

        // Estados de UI
        nenhumAndamento,
        temMultiplasEmAndamento,
        outraRotaEmAndamento,
        aba: 'andamento' as RotaTabType,
        setAba: () => {},

        // Popups
        popupConcluirRota,
        setPopupConcluirRota,
        popupNavegacao: navigationPopup,
        setPopupNavegacao: setNavigationPopup,
        paradaNavegacao: navigationStop,

        // Ações
        refresh,
        iniciarRota,
        concluirRota,
        abrirNavegacao,
        navegarParaParada,
    }), [
        routeId,
        routing,
        rota,
        paradas,
        loading,
        error,
        isStarting,
        isCompleting,
        progress,
        status,
        contagem,
        proximaParada,
        outrasParadas,
        paradasConcluidasSucesso,
        paradasConcluidasInsucesso,
        insucessoRows,
        devolucaoRows,
        nenhumAndamento,
        temMultiplasEmAndamento,
        outraRotaEmAndamento,
        popupConcluirRota,
        setPopupConcluirRota,
        navigationPopup,
        setNavigationPopup,
        navigationStop,
        refresh,
        iniciarRota,
        concluirRota,
        abrirNavegacao,
        navegarParaParada,
    ])

    return (
        <RotaContext.Provider value={value}>
            {/* Rota de serviço em campo pinta a tela de laranja — ver `ServiceFlowTheme`. */}
            <ServiceFlowTheme isFieldService={isFieldServiceRoute(routing)}>
                {children}
            </ServiceFlowTheme>
        </RotaContext.Provider>
    )
}

// ============================================
// HOOK DE ACESSO
// ============================================

/**
 * Hook para acessar o Context da Rota
 * 
 * Deve ser usado dentro de um RotaProvider.
 * 
 * @returns Objeto com todos os dados e ações do Context
 * @throws Error se usado fora de um RotaProvider
 * 
 * @example
 * ```tsx
 * function RotaHeader() {
 *   const { rota, progress, status } = useRota()
 *   
 *   return (
 *     <View>
 *       <Text>{rota?.nome}</Text>
 *       <ProgressBar progress={progress} />
 *       <Badge status={status} />
 *     </View>
 *   )
 * }
 * ```
 */
export function useRota(): RotaContextType {
    const context = useContext(RotaContext)

    if (!context) {
        throw new Error(
            'useRota deve ser usado dentro de um RotaProvider. ' +
            'Certifique-se de envolver seu componente com <RotaProvider routeId={id}>'
        )
    }

    return context
}

// ============================================
// EXPORTS
// ============================================

export { RotaContext }
