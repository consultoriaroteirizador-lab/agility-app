import { onlineManager, QueryClient } from '@tanstack/react-query'

import { drainOutbox, registerOutboxHandler } from '@/services/outbox/drainOutbox'
import { createMemoryOutboxStore } from '@/services/outbox/memoryOutboxStore'
import { subscribeOutboxDrainRequests } from '@/services/outbox/outboxEvents'
import type { OutboxItem } from '@/services/outbox/outboxTypes'

import { hasPendingRouteActions, settleRouteAction, trackPendingRouteAction, watchPendingRouteActions } from '../localProjection'
import { aguardarNoMaximo, avisarSeSemInternet, esperarFilaDaRota, runOrQueue, SO_COM_INTERNET, uriNoAparelho, vaiParaAFila } from '../runOrQueue'

// O uuid do expo-crypto vem vazio do mock nativo do jest-expo.
let mockUuidSeq = 0
jest.mock('expo-crypto', () => ({ randomUUID: () => `uuid-${++mockUuidSeq}` }))

const ERRO_DE_REDE = { success: false, error: { message: 'Sem conexão', code: 'AU-000' } }

afterEach(() => onlineManager.setOnline(true))

describe('runOrQueue (a regra única das ações da rota)', () => {
  it('online e a chamada responde: o caminho de hoje, sem fila', async () => {
    const send = jest.fn().mockResolvedValue({})
    const queue = jest.fn()
    await expect(runOrQueue(send, queue)).resolves.toBe('sent')
    expect(queue).not.toHaveBeenCalled()
  })

  it('sem rede: nem tenta a chamada, vai direto para a fila', async () => {
    onlineManager.setOnline(false)
    const send = jest.fn()
    const queue = jest.fn().mockResolvedValue(undefined)
    await expect(runOrQueue(send, queue)).resolves.toBe('queued')
    expect(send).not.toHaveBeenCalled()
  })

  it('a chamada cai por rede (sem resposta ou timeout): vai para a fila', async () => {
    const queue = jest.fn().mockResolvedValue(undefined)
    await expect(runOrQueue(() => Promise.reject(ERRO_DE_REDE), queue)).resolves.toBe('queued')
    await expect(
      runOrQueue(() => Promise.reject({ error: { code: 'AU-000', timeout: true } }), queue),
    ).resolves.toBe('queued')
    expect(queue).toHaveBeenCalledTimes(2)
  })

  it('4xx e 5xx são resposta do servidor: relança, sem fila', async () => {
    const queue = jest.fn()
    const e400 = { error: { message: 'x' }, response: { status: 400 } }
    const e500 = { error: { message: 'y' }, response: { status: 503 } }
    await expect(runOrQueue(() => Promise.reject(e400), queue)).rejects.toBe(e400)
    await expect(runOrQueue(() => Promise.reject(e500), queue)).rejects.toBe(e500)
    expect(queue).not.toHaveBeenCalled()
  })

  it('a fila não grava: relança', async () => {
    onlineManager.setOnline(false)
    const falha = new Error('disco cheio')
    await expect(runOrQueue(jest.fn(), () => Promise.reject(falha))).rejects.toBe(falha)
  })
})

describe('runOrQueue: o id da ação nasce antes do envio online', () => {
  it('o envio e a fila recebem o MESMO id (a chamada caiu por rede depois de o servidor gravar)', async () => {
    const send = jest.fn().mockRejectedValue(ERRO_DE_REDE)
    const queue = jest.fn().mockResolvedValue(undefined)
    await expect(runOrQueue(send, queue)).resolves.toBe('queued')
    const id = send.mock.calls[0][0]
    expect(typeof id).toBe('string')
    expect(id).not.toBe('')
    expect(queue).toHaveBeenCalledWith(id)
  })

  it('sem rede: a fila recebe um id', async () => {
    onlineManager.setOnline(false)
    const queue = jest.fn().mockResolvedValue(undefined)
    await runOrQueue(jest.fn(), queue)
    expect(typeof queue.mock.calls[0][0]).toBe('string')
  })

  it('cada ação tem o seu id', async () => {
    const send = jest.fn().mockResolvedValue({})
    await runOrQueue(send, jest.fn())
    await runOrQueue(send, jest.fn())
    expect(send.mock.calls[0][0]).not.toBe(send.mock.calls[1][0])
  })

  it('quem chama pode trazer o id', async () => {
    const send = jest.fn().mockRejectedValue(ERRO_DE_REDE)
    const queue = jest.fn().mockResolvedValue(undefined)
    await runOrQueue(send, queue, null, 'id-de-fora')
    expect(send).toHaveBeenCalledWith('id-de-fora')
    expect(queue).toHaveBeenCalledWith('id-de-fora')
  })
})

describe('com rede e ação da mesma rota ainda na fila: a nova vai atrás dela, na fila', () => {
  const qc = new QueryClient()
  afterEach(() => {
    settleRouteAction(qc, 'a1')
    qc.clear()
  })

  it('PENDING da mesma rota: não tenta a chamada, enfileira', async () => {
    trackPendingRouteAction(qc, 'a1', { kind: 'SERVICE_COMPLETION', routingId: 'r1', serviceId: 's1' })
    expect(hasPendingRouteActions('r1')).toBe(true)
    expect(vaiParaAFila('r1')).toBe(true)
    const send = jest.fn()
    const queue = jest.fn().mockResolvedValue(undefined)
    await expect(runOrQueue(send, queue, 'r1')).resolves.toBe('queued')
    expect(send).not.toHaveBeenCalled()
    expect(queue).toHaveBeenCalledTimes(1)
  })

  it('PENDING de outra rota: o caminho de hoje', async () => {
    trackPendingRouteAction(qc, 'a1', { kind: 'SERVICE_START', routingId: 'r2', serviceId: 's9' })
    expect(vaiParaAFila('r1')).toBe(false)
    const send = jest.fn().mockResolvedValue({})
    const queue = jest.fn()
    await expect(runOrQueue(send, queue, 'r1')).resolves.toBe('sent')
    expect(queue).not.toHaveBeenCalled()
  })

  it('a ação já foi respondida (enviada ou recusada): volta o caminho de hoje', async () => {
    trackPendingRouteAction(qc, 'a1', { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1' })
    settleRouteAction(qc, 'a1')
    expect(vaiParaAFila('r1')).toBe(false)
    const send = jest.fn().mockResolvedValue({})
    await expect(runOrQueue(send, jest.fn(), 'r1')).resolves.toBe('sent')
  })

  it('só FAILED na fila (recusada, esperando o motorista descartar): não segura a rota', async () => {
    const store = createMemoryOutboxStore()
    await store.enqueue({ id: 'f1', kind: 'SERVICE_START', owner: 't:u', files: [], payload: { routingId: 'r1', serviceId: 's1', payload: {} } })
    await store.markFailed('f1', 'Parada não pertence à sua rota.')
    await store.enqueue({ id: 'p1', kind: 'SERVICE_START', owner: 't:u', files: [], payload: { routingId: 'r3', serviceId: 's3', payload: {} } })
    const stop = watchPendingRouteActions(qc, 't:u', store)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(hasPendingRouteActions('r1')).toBe(false)
    expect(hasPendingRouteActions('r3')).toBe(true)
    stop()
  })

  it('fila vazia: online não muda', async () => {
    const send = jest.fn().mockResolvedValue({})
    const queue = jest.fn()
    await expect(runOrQueue(send, queue, 'r1')).resolves.toBe('sent')
    expect(queue).not.toHaveBeenCalled()
  })
})

describe('avisarSeSemInternet', () => {
  it('sem rede: avisa com a frase e devolve true', () => {
    onlineManager.setOnline(false)
    const showToast = jest.fn()
    expect(avisarSeSemInternet(showToast)).toBe(true)
    expect(showToast).toHaveBeenCalledWith({ message: 'Disponível só com internet.', type: 'error' })
    expect(SO_COM_INTERNET).toBe('Disponível só com internet.')
  })

  it('com rede: não avisa', () => {
    const showToast = jest.fn()
    expect(avisarSeSemInternet(showToast)).toBe(false)
    expect(showToast).not.toHaveBeenCalled()
  })
})

describe('uriNoAparelho', () => {
  it('arquivo local sim; chave e URL não', () => {
    expect(uriNoAparelho('file:///data/foto.jpg')).toBe(true)
    expect(uriNoAparelho('content://media/1')).toBe(true)
    expect(uriNoAparelho('services/s1/foto.jpg')).toBe(false)
    expect(uriNoAparelho('https://s3/foto.jpg')).toBe(false)
    expect(uriNoAparelho(undefined)).toBe(false)
  })
})

describe('aguardarNoMaximo', () => {
  it('uma promessa que nunca volta não segura quem espera além do teto', async () => {
    jest.useFakeTimers()
    let voltou = false
    const espera = aguardarNoMaximo(new Promise(() => undefined), 3000).then(() => {
      voltou = true
    })
    jest.advanceTimersByTime(3000)
    await espera
    expect(voltou).toBe(true)
    jest.useRealTimers()
  })

  it('falha da promessa não vaza', async () => {
    await expect(aguardarNoMaximo(Promise.reject(new Error('x')), 1000)).resolves.toBeUndefined()
  })
})

describe('esperarFilaDaRota (código que só o servidor confere, com rede e ação da rota na fila)', () => {
  const qc = new QueryClient()
  let pararDeEscutar: (() => void) | undefined
  afterEach(() => {
    pararDeEscutar?.()
    pararDeEscutar = undefined
    settleRouteAction(qc, 'a1')
    qc.clear()
    jest.useRealTimers()
  })

  /** A drenagem do dono, como o useOutboxSync faz a cada pedido. */
  async function filaComUmItem(handler: (item: OutboxItem) => Promise<void>) {
    const store = createMemoryOutboxStore()
    await store.enqueue({ id: 'a1', kind: 'SERVICE_START', owner: 't:u', files: [], payload: { routingId: 'r1', serviceId: 's1', payload: {} } })
    registerOutboxHandler('SERVICE_START', handler)
    trackPendingRouteAction(qc, 'a1', { kind: 'SERVICE_START', routingId: 'r1', serviceId: 's1' })
    const drain = jest.fn(() => {
      drainOutbox('t:u', store).catch(() => undefined)
    })
    pararDeEscutar = subscribeOutboxDrainRequests(drain)
    return drain
  }

  it('fila da rota vazia: segue na hora, sem pedir envio', async () => {
    const drain = jest.fn()
    pararDeEscutar = subscribeOutboxDrainRequests(drain)
    await expect(esperarFilaDaRota('r1')).resolves.toBe(true)
    expect(drain).not.toHaveBeenCalled()
  })

  it('pede o envio e espera: a ação anterior saiu, a fila da rota esvaziou', async () => {
    const drain = await filaComUmItem(async item => {
      settleRouteAction(qc, item.id)
    })
    await expect(esperarFilaDaRota('r1')).resolves.toBe(true)
    expect(drain).toHaveBeenCalledTimes(1)
    expect(hasPendingRouteActions('r1')).toBe(false)
  })

  it('o envio parou por rede: devolve false sem esperar o teto', async () => {
    await filaComUmItem(() => Promise.reject(ERRO_DE_REDE))
    const inicio = Date.now()
    await expect(esperarFilaDaRota('r1', 5000)).resolves.toBe(false)
    expect(Date.now() - inicio).toBeLessThan(2000)
    expect(hasPendingRouteActions('r1')).toBe(true)
  })

  it('envio que não volta: para de esperar no teto e devolve false', async () => {
    await filaComUmItem(() => new Promise(() => undefined))
    jest.useFakeTimers()
    const espera = esperarFilaDaRota('r1', 10_000)
    await jest.advanceTimersByTimeAsync(10_000)
    await expect(espera).resolves.toBe(false)
  })
})
