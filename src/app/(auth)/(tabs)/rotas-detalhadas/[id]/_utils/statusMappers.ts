/**
 * Utilitários de Mapeamento de Status
 * 
 * Este arquivo contém funções para mapear dados do backend
 * para formatos utilizados na UI da tela de detalhes da rota.
 * 
 * @module rotas-detalhadas/utils/statusMappers
 */

import type { ParadaStatus } from '@/domain/agility/routing/parada.types'
import type { ServiceResponse } from '@/domain/agility/service/dto'
import { ServiceType } from '@/domain/agility/service/dto/types'
import type { StatusColorConfig } from '@/theme'

// As regras de status da parada/rota e o mapeamento pedido -> parada moram em
// `@/domain/agility/routing/paradaStatus`; aqui fica só o que é de tela.

// ============================================
// CONSTANTES DE MAPEAMENTO
// ============================================

/**
 * Labels de status de parada para exibição
 */
export const PARADA_STATUS_LABELS: Record<ParadaStatus, string> = {
    'pendente': 'Pendente',
    'em-andamento': 'Em andamento',
    'em-atendimento': 'Em atendimento',
    'concluida-sucesso': 'Concluída',
    'concluida-insucesso': 'Insucesso',
}

/**
 * Cores associadas aos status de parada
 */
export const PARADA_STATUS_COLORS: Record<ParadaStatus, string> = {
    'pendente': 'gray400',
    'em-andamento': 'primary100',
    'em-atendimento': 'secondary100',
    'concluida-sucesso': 'greenSuccess',
    'concluida-insucesso': 'redError',
}

/**
 * Selo de status (fundo, texto e borda) — UM dono para a linguagem de cor.
 *
 * O mesmo status aparece no card da lista da rota e no card de cada nota dentro
 * da parada agrupada. Se cada tela pintasse do seu jeito, o motorista teria que
 * aprender duas linguagens para a mesma informação.
 */
export const PARADA_STATUS_CHIP: Record<ParadaStatus, StatusColorConfig> = {
    'pendente': {
        label: 'Pendente',
        bgColor: 'gray100',
        textColor: 'gray600',
        borderColor: 'gray200',
    },
    'em-andamento': {
        label: 'Em andamento',
        bgColor: 'primary10',
        textColor: 'primary100',
        borderColor: 'primary100',
    },
    'em-atendimento': {
        label: 'Em atendimento',
        // Âmbar, não laranja: em rota de serviço o laranja é a cor da ROTA
        // (ver `serviceTheme`) e este chip desapareceria dentro do card.
        bgColor: 'yellow40',
        textColor: 'gray800',
        borderColor: 'yellow100',
    },
    'concluida-sucesso': {
        label: 'Concluída',
        bgColor: 'tertiary10',
        textColor: 'tertiary100',
        borderColor: 'tertiary100',
    },
    'concluida-insucesso': {
        label: 'Insucesso',
        bgColor: 'redError',
        textColor: 'white',
        borderColor: 'redError',
    },
}

// ============================================
// FUNÇÕES DE MAPEAMENTO
// ============================================

/** Rotas do fluxo por-pedido que o índice de notas (Task 5) e o auto-redirect da tela da parada abrem. */
export type StopServiceRoutePath =
    | '/rotas-detalhadas/[id]/parada/[pid]/entrega'
    | '/rotas-detalhadas/[id]/parada/[pid]/coleta'
    | '/rotas-detalhadas/[id]/parada/[pid]/service'

/**
 * Mapeia o tipo do serviço para a rota do fluxo por-pedido (DELIVERY/PICKUP/
 * SERVICE). TRANSFER e RETURN não passam por aqui — `stopKeyOf` nunca os
 * agrupa (são sempre `solo:`), então uma parada agrupada (N>1) nunca tem
 * esses tipos; o default de DELIVERY cobre esse caso e qualquer tipo
 * desconhecido.
 */
export function pathForServiceType(serviceType: ServiceType | string | null | undefined): StopServiceRoutePath {
    if (serviceType === ServiceType.PICKUP) {
        return '/rotas-detalhadas/[id]/parada/[pid]/coleta'
    }
    if (serviceType === ServiceType.SERVICE) {
        return '/rotas-detalhadas/[id]/parada/[pid]/service'
    }
    return '/rotas-detalhadas/[id]/parada/[pid]/entrega'
}

/**
 * Rota do fluxo da NOTA `pid` dentro de uma parada agrupada. O agrupamento usa o
 * sentido (`stopGrouping.ts`), e DELIVERY e SERVICE têm o mesmo (D): uma parada
 * pode misturar entrega e serviço, e cada nota abre o fluxo do PRÓPRIO tipo. O
 * tipo da navegação só vale quando a nota ainda não está na lista (loading).
 */
export function rotaDaNotaDe(pedidos: ServiceResponse[], pid: string, tipoDaNavegacao?: ServiceType | string | null): StopServiceRoutePath {
    return pathForServiceType(pedidos.find((p) => p.id === pid)?.serviceType ?? tipoDaNavegacao)
}

/**
 * Retorna o label de exibição do status da parada
 * 
 * @param status - Status da parada
 * @returns Label formatado para exibição
 */
export function getParadaStatusLabel(status: ParadaStatus): string {
    return PARADA_STATUS_LABELS[status]
}

/**
 * Retorna a cor associada ao status da parada
 * 
 * @param status - Status da parada
 * @returns Nome da cor para uso no tema
 */
export function getParadaStatusColor(status: ParadaStatus): string {
    return PARADA_STATUS_COLORS[status]
}
