/**
 * A parte de tela da parada agrupada: a rota do fluxo por tipo de nota e a lista de insucesso/ledger da rota. As
 * regras puras (agrupamento, status, contagem) estão em `src/domain/agility/routing/__tests__/paradaAgrupada.test.ts`.
 */
import type { RouteNonDeliveredItemResponse } from '@/domain/agility/routing/dto'
import type { Parada } from '@/domain/agility/routing/parada.types'
import {
    collectLiveServiceIds,
    countParadasByStatus,
    findParadasConcluidasInsucesso,
    mapServicesToParadas,
    withLedgerNonDelivered,
} from '@/domain/agility/routing/routeCalculations'
import type { ServiceResponse } from '@/domain/agility/service/dto'
import { ServiceType } from '@/domain/agility/service/dto/types'

import { buildInsucessoList, countLedgerOnly } from '../routeNonDelivered'
import { pathForServiceType, rotaDaNotaDe } from '../statusMappers'

function parada(over: Partial<Parada> & { serviceId: string }): Parada {
    return {
        numero: 1,
        nome: 'Cliente',
        endereco: 'Rua X',
        horarioInicio: '--:--',
        horarioFim: '--:--',
        tipo: 'Entrega',
        status: 'pendente',
        pedidos: [],
        chaveParada: `addr:1|cli:${over.serviceId}`,
        ...over,
    } as Parada
}

// `status` aqui aceita string solta (não só `ServiceStatus`) porque os testes
// abaixo montam overrides com valores crus ('COMPLETED', 'FAILED', ...) — mais
// perto do que o backend manda na prática do que o enum tipado.
type PedidoOverrides = Partial<Omit<ServiceResponse, 'status'>> & { status?: string }

function pedido(over: PedidoOverrides & { id: string }): ServiceResponse {
    return {
        addressId: 'addr-1',
        customerId: 'cli-1',
        fantasyName: 'SAO LUIZ CRATO',
        responsible: null,
        serviceType: ServiceType.DELIVERY,
        status: 'PENDING',
        isPending: true,
        isInProgress: false,
        isInAttendance: false,
        isCompleted: false,
        isCanceled: false,
        isFailed: false,
        sequenceOrder: 0,
        address: { formattedAddress: 'Rua X, 100' },
        ...over,
    } as unknown as ServiceResponse
}

describe('pathForServiceType', () => {
    it('DELIVERY → tela de entrega', () => {
        expect(pathForServiceType(ServiceType.DELIVERY)).toBe('/rotas-detalhadas/[id]/parada/[pid]/entrega')
    })

    it('PICKUP → tela de coleta', () => {
        expect(pathForServiceType(ServiceType.PICKUP)).toBe('/rotas-detalhadas/[id]/parada/[pid]/coleta')
    })

    it('SERVICE → tela de serviço', () => {
        expect(pathForServiceType(ServiceType.SERVICE)).toBe('/rotas-detalhadas/[id]/parada/[pid]/service')
    })

    it('tipo desconhecido/nulo → default de entrega (mesmo fallback do índice de notas)', () => {
        expect(pathForServiceType(null)).toBe('/rotas-detalhadas/[id]/parada/[pid]/entrega')
        expect(pathForServiceType('QUALQUER_OUTRO')).toBe('/rotas-detalhadas/[id]/parada/[pid]/entrega')
    })
})

describe('rotaDaNotaDe (backlog: parada agrupada mista)', () => {
    const entrega = { id: 'd1', serviceType: ServiceType.DELIVERY } as unknown as ServiceResponse
    const servico = { id: 's1', serviceType: ServiceType.SERVICE } as unknown as ServiceResponse

    it('rotaDaNotaDe: grupo [DELIVERY, SERVICE], a nota do SERVICE abre o fluxo de serviço', () => {
        expect(rotaDaNotaDe([entrega, servico], 's1', ServiceType.DELIVERY)).toBe('/rotas-detalhadas/[id]/parada/[pid]/service')
    })

    it('rotaDaNotaDe: grupo [SERVICE, DELIVERY], a nota de entrega abre o fluxo de entrega', () => {
        expect(rotaDaNotaDe([servico, entrega], 'd1', ServiceType.SERVICE)).toBe('/rotas-detalhadas/[id]/parada/[pid]/entrega')
    })

    it('rotaDaNotaDe: pid fora da lista (ainda carregando) cai no tipo do pedido da navegação', () => {
        expect(rotaDaNotaDe([], 's1', ServiceType.SERVICE)).toBe('/rotas-detalhadas/[id]/parada/[pid]/service')
    })
})
// ============================================================================
// LEDGER DE NÃO-ENTREGUES × PARADA AGRUPADA
// ============================================================================

/**
 * O dedup do ledger conta "pedidos que saíram da rota" = os que NÃO têm mais
 * parada viva. Antes do agrupamento cada pedido era a sua própria `Parada`, então
 * o `serviceId` da parada bastava como identidade. Com o agrupamento
 * `parada.serviceId` é só o REPRESENTANTE (`pedidos[0]`) — as notas 2..N ficavam
 * invisíveis ao dedup e eram contadas como "saíram da rota" mesmo estando ali,
 * na mesma porta, na tela.
 *
 * Um pedido com insucesso mantém o `routingId` E aparece no ledger (é o caso que
 * `routeNonDelivered.test.ts` já cobre para o dedup), então isto NÃO é borda: é
 * o caminho comum de "motorista recusa uma nota de uma porta com várias".
 */
function ledgerItem(
    over: Partial<RouteNonDeliveredItemResponse> & { serviceId: string },
): RouteNonDeliveredItemResponse {
    return {
        serviceCode: 'COD-000',
        recipientName: 'Cliente Ledger',
        address: 'Rua Ledger, 200',
        kind: 'ORDER_FAILURE',
        outcome: 'FAILED',
        reasonName: 'Recusado pelo cliente',
        currentStatus: null,
        occurredAt: '2026-07-30T12:00:00.000Z',
        ...over,
    }
}

/** Porta de 5 notas; a nota `n2` fecha em insucesso, as outras conforme `resto`. */
function portaDe5ComN2EmInsucesso(resto: PedidoOverrides) {
    return [0, 1, 2, 3, 4].map((i) =>
        pedido({
            id: `n${i}`,
            sequenceOrder: i,
            ...(i === 2
                ? { isFailed: true, isPending: false, status: 'FAILED' }
                : resto),
        }),
    )
}

describe('dedup do ledger com parada agrupada', () => {
    it('grupo de 5 com 1 nota em insucesso (ainda pendente) → 1 parada e 5 notas, não 2 e 6', () => {
        const services = portaDe5ComN2EmInsucesso({ isPending: true })
        const paradas = mapServicesToParadas(services)
        const ledger = [ledgerItem({ serviceId: 'n2' })]

        expect(paradas).toHaveLength(1)
        expect(paradas[0].status).toBe('pendente')

        const contagem = withLedgerNonDelivered(
            countParadasByStatus(paradas),
            countLedgerOnly(collectLiveServiceIds(paradas), ledger),
        )

        expect(contagem.total).toBe(1)
        expect(contagem.notasTotal).toBe(5)
        expect(contagem.concluidas).toBe(0)
        expect(contagem.notasConcluidas).toBe(1)

        // Prova do defeito que isto corrige: a derivação antiga passava só o
        // `serviceId` das paradas de INSUCESSO. Aqui a parada é pendente (a porta
        // não fechou), então a lista ia vazia, a nota `n2` parecia ter saído da
        // rota e a tela lia "1 de 2 paradas · 2 de 6 notas" numa rota de 1 parada
        // e 5 notas.
        const derivacaoAntiga = findParadasConcluidasInsucesso(paradas).map((p) => p.serviceId)
        const contagemAntiga = withLedgerNonDelivered(
            countParadasByStatus(paradas),
            countLedgerOnly(derivacaoAntiga, ledger),
        )
        expect(contagemAntiga.total).toBe(2)
        expect(contagemAntiga.notasTotal).toBe(6)
    })

    it('paridade com o histórico: a mesma rota conta igual nas duas telas', () => {
        // `menu/historico/[routeId]` passa TODOS os ids de serviço ao dedup; a tela
        // da rota ao vivo passa as paradas. Enquanto as duas derivações não
        // concordarem, a mesma rota reporta números diferentes em cada tela.
        const services = portaDe5ComN2EmInsucesso({ isPending: true })
        const paradas = mapServicesToParadas(services)
        const ledger = [ledgerItem({ serviceId: 'n2' }), ledgerItem({ serviceId: 'saiu-da-rota', outcome: 'CANCELED' })]

        expect(countLedgerOnly(collectLiveServiceIds(paradas), ledger)).toBe(
            countLedgerOnly(services.map((s) => s.id), ledger),
        )
        expect(countLedgerOnly(collectLiveServiceIds(paradas), ledger)).toBe(1)
    })

    it('parada sem `pedidos` (dado não carregado) ainda expõe o representante ao dedup', () => {
        const p = parada({ serviceId: 'so-representante', pedidos: [] })
        expect(collectLiveServiceIds([p])).toEqual(['so-representante'])
    })
})

describe('lista de insucesso com parada agrupada (§3.3)', () => {
    it('grupo misto (4 entregues + 1 insucesso) → UMA linha da porta, com "4 de 5", sem linha fantasma da nota', () => {
        const services = portaDe5ComN2EmInsucesso({ isCompleted: true, isPending: false, status: 'COMPLETED' })
        const paradas = mapServicesToParadas(services)
        const ledger = [ledgerItem({ serviceId: 'n2', reasonName: 'Endereço não encontrado' })]

        expect(paradas[0].status).toBe('concluida-insucesso')

        const rows = buildInsucessoList(findParadasConcluidasInsucesso(paradas), ledger)

        // Antes: 2 linhas — a da porta (chaveada no representante `n0`, que na
        // verdade foi ENTREGUE) e a da nota `n2` vinda do ledger.
        expect(rows).toHaveLength(1)
        expect(rows[0].serviceId).toBe('n0')
        // O desfecho/motivo continuam vindo do ledger, que é a fonte da verdade.
        expect(rows[0].outcome).toBe('FAILED')
        expect(rows[0].reasonName).toBe('Endereço não encontrado')
        // E a linha carrega o recorte do §3.3: "4 de 5 entregues".
        expect(rows[0].totalNotas).toBe(5)
        expect(rows[0].notasEntregues).toBe(4)
    })

    it('contador e lista não divergem: uma linha por parada de insucesso + uma por pedido que saiu da rota', () => {
        const services = portaDe5ComN2EmInsucesso({ isCompleted: true, isPending: false, status: 'COMPLETED' })
        const paradas = mapServicesToParadas(services)
        const ledger = [
            ledgerItem({ serviceId: 'n2' }),
            ledgerItem({ serviceId: 'fora-1', outcome: 'CANCELED' }),
            ledgerItem({ serviceId: 'fora-2', outcome: 'RETURNED_TO_POOL' }),
        ]

        const contagem = withLedgerNonDelivered(
            countParadasByStatus(paradas),
            countLedgerOnly(collectLiveServiceIds(paradas), ledger),
        )
        const rows = buildInsucessoList(findParadasConcluidasInsucesso(paradas), ledger)

        expect(rows).toHaveLength(contagem.concluidasInsucesso)
        expect(contagem.total).toBe(3)
        expect(contagem.notasTotal).toBe(7)
    })

    it('parada de insucesso de UMA nota continua idêntica ao comportamento anterior', () => {
        const paradas = mapServicesToParadas([
            pedido({ id: 'unico', sequenceOrder: 0, isFailed: true, isPending: false, status: 'FAILED' }),
        ])
        const rows = buildInsucessoList(
            findParadasConcluidasInsucesso(paradas),
            [ledgerItem({ serviceId: 'unico', serviceCode: 'COD-9' })],
        )

        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({ serviceId: 'unico', code: 'COD-9', outcome: 'FAILED' })
        expect(rows[0].totalNotas).toBe(1)
    })
})
