/**
 * Barrel export para utilitários de rotas detalhadas
 * 
 * Este arquivo exporta todas as funções utilitárias
 * para facilitar importações.
 * 
 * @module rotas-detalhadas/utils
 */

// ============================================
// STATUS MAPPERS (só o que é de tela)
// ============================================
//
// As regras de parada e de rota (status, mapeamento pedido -> parada, contagem,
// progresso, filtros) moram em `@/domain/agility/routing/` (`paradaStatus`,
// `routeCalculations`, `stopGrouping`, `parada.types`).

export {
    // Constantes
    PARADA_STATUS_COLORS,
    PARADA_STATUS_LABELS,

    // Funções de exibição e navegação
    getParadaStatusLabel,
    getParadaStatusColor,
    pathForServiceType,
    rotaDaNotaDe,
    type StopServiceRoutePath,
} from './statusMappers'

// ============================================
// NÃO-ENTREGUES (LEDGER)
// ============================================

export {
    type InsucessoRow,
    buildInsucessoList,
    countLedgerOnly,
    outcomeLabel,
} from './routeNonDelivered'

// ============================================
// DEVOLUÇÃO PENDENTE ("Devolver ao CD")
// ============================================

export {
    type DevolucaoRow,
    buildDevolucaoList,
    devolucaoDesfechoLabel,
    devolucaoInstrucao,
    textoConcluirRota,
} from './devolucaoPendente'

// ============================================
// EXIBIÇÃO DA PARADA (selo de notas / progresso)
// ============================================

export {
    type NotaFiscalInput,
    type NotasBadge,
    type NotasBadgeInput,
    formatNotasLabel,
    formatResumoDaNota,
    resolveNotaFiscalLabel,
    resolveNotasBadge,
    resolveParadaAtendida,
    resolveParadaAtendidaElegivel,
    resolveProgressoTexto,
    resolveTemEtapaPropriaAntesDoAtendimento,
    temOutraNotaPorTrabalhar,
} from './paradaDisplay'

// ============================================
// COMPROVANTE DO HANDOFF CD -> CD (TransferComprovanteStep)
// ============================================

export {
    type TransferComprovanteCompletion,
    type TransferComprovanteState,
    resolveTransferComprovanteCompletion,
} from './transferComprovanteCompletion'

// ============================================
// RESERVA DE POLLING
// ============================================

export {
    INTERVALO_RESERVA_MS,
    intervaloDeReserva,
} from './pollingReserva'

// ============================================
// COMPOSIÇÃO DA ROTA (cavalo + carretas)
// ============================================

export { formatComposicao } from './composicao'
