/**
 * Tipos da parada da rota: o status de uma parada e da rota, e a parada como as telas a mostram (um grupo de pedidos
 * contíguos na mesma porta). Moram no domínio porque as regras de `routeCalculations`/`paradaStatus` os produzem.
 *
 * @module domain/agility/routing/parada.types
 */

import type { ServiceResponse } from '@/domain/agility/service/dto'

// ============================================
// STATUS TYPES
// ============================================

/**
 * Status possíveis de uma parada
 * 
 * - pendente: Parada ainda não iniciada
 * - em-andamento: A caminho do cliente (IN_PROGRESS)
 * - em-atendimento: Chegou no cliente e está atendendo (IN_ATTENDANCE)
 * - concluida-sucesso: Parada finalizada com sucesso
 * - concluida-insucesso: Parada finalizada com falha/cancelamento
 */
export type ParadaStatus =
    | 'pendente'
    | 'em-andamento'
    | 'em-atendimento'
    | 'concluida-sucesso'
    | 'concluida-insucesso'

/**
 * Status possíveis de uma rota
 * 
 * - pendente: Rota aguardando início
 * - em-andamento: Rota em execução
 * - concluida: Rota finalizada
 * - cancelada: Rota cancelada
 */
export type RotaStatus =
    | 'pendente'
    | 'em-andamento'
    | 'concluida'
    | 'cancelada'


/**
 * Tipo de tab ativa na tela de detalhes da rota
 */
export type RotaTabType = 'andamento' | 'concluido'

// ============================================
// DOMAIN TYPES
// ============================================

/**
 * Interface para parada formatada exibida na UI
 * 
 * Esta interface representa uma parada após transformação
 * dos dados do serviço para exibição na tela.
 */
export interface Parada {
    /** Número sequencial da parada na rota (1-indexed) */
    numero: number

    /** ID do serviço associado à parada */
    serviceId: string

    /**
     * Pedidos desta parada, na ordem do itinerário. SEMPRE tem ao menos 1.
     * `serviceId` acima é o do REPRESENTANTE (`pedidos[0]`) — o agrupamento é
     * aditivo justamente para que quem só lê `serviceId` continue funcionando.
     */
    pedidos: ServiceResponse[]

    /** Chave de agrupamento (ver `_utils/stopGrouping`). Uso interno/diagnóstico. */
    chaveParada: string

    /**
     * A mesma porta aparece em OUTRA parada da rota. Acontece em rota legada
     * (planejada antes da Camada 1) ou reordenada à mão: os pedidos não estão
     * contíguos e o app não funde o que o itinerário separou. Serve para avisar
     * o motorista — é comportamento correto, mas parece defeito.
     */
    enderecoRepetido?: boolean

    /** Nome do cliente/local da parada */
    nome: string

    /** Endereço formatado da parada */
    endereco: string

    /**
     * Origem (coleta) e destino (entrega) formatados para TRANSFER
     * ponto-a-ponto. Nulos para os demais tipos de serviço.
     */
    enderecoColeta?: string | null
    enderecoEntrega?: string | null

    /** Horário de início previsto (formato HH:MM) */
    horarioInicio: string

    /** Horário de término previsto (formato HH:MM) */
    horarioFim: string

    /** ETA prevista crua (ISO) — previsão atual (reprojetada na execução) */
    estimatedArrivalISO?: string | null

    /** Baseline do primeiro plano (ISO) — usada p/ medir atraso vs. plano original */
    plannedArrivalISO?: string | null

    /** Janela de atendimento contratada do pedido (ISO) — compromisso com o cliente */
    promisedStartISO?: string | null
    promisedEndISO?: string | null

    /** Conclusão real (ISO) — usada para "entregue em atraso" (× promisedEnd). */
    completedAtISO?: string | null

    /** Atrasada vs. ETA do ORS (plano). Snapshot do backend no fetch. */
    isLateToEta?: boolean

    /** Fora da janela contratada (SLA). Snapshot do backend no fetch. */
    isLateToWindow?: boolean

    /** Minutos de atraso vs. ETA (positivo = atrasado); null quando não se aplica. */
    delayMinutes?: number | null

    /** Tipo de serviço (Instalação, Entrega, Manutenção, etc.) */
    tipo: string

    /** Parada com coleta/devolução no mesmo stop (entrega + retorno) */
    hasReturn?: boolean

    /** Parada de RETORNO: última parada no CD/origem (check-in + conferência) */
    isRetorno?: boolean

    /** Status atual da parada */
    status: ParadaStatus

    /** Resultado derivado do check dos materiais (FULL/WITH_ISSUES) quando concluída. */
    deliveryOutcome?: 'FULL' | 'WITH_ISSUES' | null
}

/**
 * Mapa de tipos de serviço para labels em português
 */
export type ServiceTypeLabelMap = {
    [key: string]: string
}
