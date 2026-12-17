import { onlineManager, type QueryClient } from '@tanstack/react-query'

import { driverService } from '@/domain/agility/driver/driverService'
import { formGroupService } from '@/domain/agility/form-group/formGroupService'
import { fuelEntryAPI } from '@/domain/agility/fuelEntry/fuelEntryAPI'
import { orderOccurrenceReasonService } from '@/domain/agility/order-occurrence-reason/orderOccurrenceReasonService'
import { routingService } from '@/domain/agility/routing/routingService'
import { findMyActiveRoutings } from '@/domain/agility/routing/useCase/useFindMyRoutings'
import { lineRoute } from '@/domain/agility/service/serviceLines'
import { serviceService } from '@/domain/agility/service/serviceService'
import { FUEL_CONTEXT_KEY, KEY_DRIVER, KEY_FORM_GROUPS, KEY_OCCURRENCE_REASONS, KEY_ROUTINGS, KEY_SERVICES, MY_ACTIVE_ROUTINGS_KEY } from '@/domain/queryKeys'
import { tentarDeNovoSeCaiuARede } from '@/services/network/queryRetry'
import { saveFuelContextMirror } from '@/services/storage/fuelContextStorage'
import { saveOccurrenceReasonsMirror } from '@/services/storage/occurrenceReasonsStorage'

import { PERSIST_MAX_AGE_MS } from './routePersistPolicy'

// Sem observador a query some do cache em 5 min (gcTime padrão) e sai do disco junto: aqui vale o tempo do disco.
const MAX_PARALLEL = 4
/** O que as telas acabaram de buscar não se busca de novo; o que veio do disco (velho) sim. */
const FRESH_MS = 30_000

/** Roda `tasks` com no máximo `limit` ao mesmo tempo. Erro de uma tarefa nunca derruba as outras. */
async function runPool(tasks: readonly (() => Promise<unknown>)[], limit: number): Promise<void> {
  let next = 0
  const worker = async () => {
    while (next < tasks.length) {
      const task = tasks[next++]
      try {
        await task()
      } catch {
        // pré-carga é best-effort: o que falhou a tela busca quando abrir
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker))
}

type CacheFetch = <T>(queryKey: readonly unknown[], queryFn: () => Promise<T>) => Promise<T>

function cacheFetch(qc: QueryClient): CacheFetch {
  return (queryKey, queryFn) =>
    qc.fetchQuery({ queryKey, queryFn, staleTime: FRESH_MS, gcTime: PERSIST_MAX_AGE_MS, retry: tentarDeNovoSeCaiuARede })
}

/** O que não depende da rota: lista de rotas ativas, motivos de ocorrência, motorista e o espelho do abastecimento. */
function sharedTasks(fetch: CacheFetch, owner: string | null | undefined): (() => Promise<unknown>)[] {
  const reasons = (context: 'LAST_MILE' | 'TRANSFER') => async () => {
    const res = await orderOccurrenceReasonService.findAllActive(context)
    const list = res.result ?? []
    if (list.length > 0) void saveOccurrenceReasonsMirror(list, context)
    return list
  }
  return [
    () => fetch(MY_ACTIVE_ROUTINGS_KEY, findMyActiveRoutings),
    () => fetch([KEY_OCCURRENCE_REASONS, 'LAST_MILE'], reasons('LAST_MILE')),
    () => fetch([KEY_OCCURRENCE_REASONS, 'TRANSFER'], reasons('TRANSFER')),
    () => fetch([KEY_DRIVER, 'me'], () => driverService.getMe()),
    // Pela chave da tela: direto na API, o useFuelEntryContext não via a resposta e buscava de novo.
    async () => {
      if (!owner) return
      await fetch(FUEL_CONTEXT_KEY, async () => {
        const ctx = await fuelEntryAPI.getContext()
        await saveFuelContextMirror(owner, ctx)
        return ctx
      })
    },
  ]
}

/**
 * A parte de [prefetchRouteForOffline] que vale para todas as rotas. A pré-carga das rotas do dia chama isto uma
 * vez e cada rota com `skipShared`: antes, com 3 rotas, a lista e o contexto de abastecimento saíam 3 vezes.
 */
export async function prefetchSharedForOffline(qc: QueryClient, options?: { owner?: string | null }): Promise<void> {
  if (!onlineManager.isOnline()) return
  await runPool(sharedTasks(cacheFetch(qc), options?.owner), MAX_PARALLEL)
}

/**
 * Guarda no cache (e, pelo persister, no aparelho) tudo o que a rota precisa para abrir sem rede: a lista
 * de rotas, a rota (e o formulário pré-rota pendente), as paradas, cada parada com suas linhas e formulários, mapa, devoluções, não-entregues,
 * motivos de ocorrência e o motorista. As chaves e funções são as MESMAS dos hooks das telas
 * (useFindMyRoutings, useFindOneRouting, useFindServicesByRoutingId, useFindOneService, useGetServiceLines,
 * useFindFormGroup, useFindOccurrenceReasons, useGetMe, useGetRoutingMapData, usePendingReturns,
 * useRouteNonDelivered): outra chave ou outro formato e a tela não lê o que foi pré-carregado.
 *
 * Também grava o espelho do contexto de abastecimento (`owner` = dono da fila): hoje ele só nasce quando o
 * Menu abre com rede, e quem nunca abriu o Menu online ficaria sem "Abastecer" offline.
 *
 * Sem rede não faz nada: a busca ficaria pausada e travaria o pool. No máximo 4 em paralelo; erro por item é ignorado.
 */
export async function prefetchRouteForOffline(
  qc: QueryClient,
  routingId: string,
  options?: { owner?: string | null; skipShared?: boolean },
): Promise<void> {
  if (!onlineManager.isOnline()) return

  const fetch = cacheFetch(qc)
  let services: { id?: string }[] = []

  await runPool(
    [
      async () => {
        const res = await fetch([KEY_SERVICES, 'routing', routingId], () => serviceService.findByRoutingId(routingId))
        services = res?.result ?? []
      },
      async () => {
        const res = await fetch([KEY_ROUTINGS, routingId], () => routingService.findById(routingId))
        // O formulário pré-rota pendente, na chave do useFindFormGroup da tela: sem ele, a rota não começa offline.
        const preRota = res?.result?.preRouteForm
        if (preRota?.status === 'PENDING' && preRota.formGroupId) {
          const formGroupId = preRota.formGroupId
          await fetch([KEY_FORM_GROUPS, formGroupId], () => formGroupService.findOne(formGroupId))
        }
      },
      () => fetch([KEY_ROUTINGS, 'map-data', routingId], () => routingService.getMapData(routingId)),
      () => fetch([KEY_ROUTINGS, 'pending-returns', routingId], () => routingService.findPendingReturns(routingId)),
      () => fetch([KEY_ROUTINGS, 'non-delivered', routingId], () => routingService.findNonDelivered(routingId)),
      ...(options?.skipShared ? [] : sharedTasks(fetch, options?.owner)),
    ],
    MAX_PARALLEL,
  )

  const stopTasks = services
    .map(s => s.id)
    .filter((id): id is string => !!id)
    .map(id => async () => {
      const res = await fetch([KEY_SERVICES, id], () => serviceService.findOne(id))
      const service = res?.result
      if (!service) return
      // Linhas e formulários da parada, em sequência: o limite de 4 vale por parada em curso.
      await fetch(['serviceLines', id, lineRoute(service.serviceType)], () => serviceService.getLines(id, service.serviceType)).catch(() => undefined)
      for (const formId of service.formGroupIds ?? []) {
        await fetch([KEY_FORM_GROUPS, formId], () => formGroupService.findOne(formId)).catch(() => undefined)
      }
    })

  await runPool(stopTasks, MAX_PARALLEL)
}
