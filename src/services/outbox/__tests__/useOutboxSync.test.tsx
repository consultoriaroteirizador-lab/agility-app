import React from 'react'

import { onlineManager } from '@tanstack/react-query'
import TestRenderer, { act } from 'react-test-renderer'

import { drainOutbox } from '../drainOutbox'
import { createMemoryOutboxStore } from '../memoryOutboxStore'
import { requestOutboxDrain } from '../outboxEvents'
import { esperaDaTentativa, useOutboxSync } from '../useOutboxSync'

jest.mock('../drainOutbox', () => ({ drainOutbox: jest.fn().mockResolvedValue({ sent: 0, failed: 0, stoppedOnNetwork: false, heldByServer: false }) }))
jest.mock('../getOutboxStore', () => ({ getOutboxStore: jest.fn() }))
jest.mock('expo-network', () => ({ addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })) }))

let mockAuth: { authCredentials: { tenantId?: string } | null; userAuth: { id?: string } | null }
jest.mock('@/services/authCredentials/useAuthCredentialsService', () => ({
  useAuthCredentialsService: () => mockAuth,
}))

function Probe() {
  useOutboxSync()
  return null
}

const drain = drainOutbox as jest.Mock
const as = (tenantId?: string, id?: string) => ({ authCredentials: { tenantId }, userAuth: { id } })

describe('useOutboxSync', () => {
  beforeEach(() => drain.mockClear())

  it('drena para o dono e cancela o dreno antigo quando o dono muda', () => {
    mockAuth = as('t', 'a')
    let r!: TestRenderer.ReactTestRenderer
    act(() => {
      r = TestRenderer.create(<Probe />)
    })
    expect(drain).toHaveBeenCalledTimes(1)
    expect(drain.mock.calls[0][0]).toBe('t:a')
    const isCurrentA = drain.mock.calls[0][2].isCurrent
    expect(isCurrentA()).toBe(true)

    mockAuth = as('t', 'b')
    act(() => r.update(<Probe />))
    expect(isCurrentA()).toBe(false)
    expect(drain).toHaveBeenCalledTimes(2)
    expect(drain.mock.calls[1][0]).toBe('t:b')
    expect(drain.mock.calls[1][2].isCurrent()).toBe(true)

    act(() => r.unmount())
    expect(drain.mock.calls[1][2].isCurrent()).toBe(false)
  })

  it('sem tenant ou usuário não drena', () => {
    mockAuth = as('t', undefined)
    let r!: TestRenderer.ReactTestRenderer
    act(() => {
      r = TestRenderer.create(<Probe />)
    })
    expect(drain).not.toHaveBeenCalled()
    act(() => r.unmount())
  })

  it('pedido de drenagem (depois de enfileirar) drena uma vez; as mudanças da própria drenagem não drenam de novo', async () => {
    mockAuth = as('t', 'a')
    let r!: TestRenderer.ReactTestRenderer
    act(() => {
      r = TestRenderer.create(<Probe />)
    })
    drain.mockClear()

    const store = createMemoryOutboxStore()
    await act(async () => {
      await store.enqueue({ id: '1', kind: 'FUEL_ENTRY', owner: 't:a', payload: {}, files: [] })
      requestOutboxDrain()
    })
    expect(drain).toHaveBeenCalledTimes(1)
    expect(drain.mock.calls[0][0]).toBe('t:a')
    expect(drain.mock.calls[0][2].isCurrent()).toBe(true)

    // O que a drenagem faz na fila (tentativa, recusado, enviado) avisa a UI, mas não pede outra drenagem.
    await act(async () => {
      await store.bumpAttempt('1', 'Sem conexão.')
      await store.markFailed('1', 'x')
      await store.markSent('1')
    })
    expect(drain).toHaveBeenCalledTimes(1)

    act(() => r.unmount())
    requestOutboxDrain()
    expect(drain).toHaveBeenCalledTimes(1)
  })
})

describe('nova tentativa depois de parar por rede', () => {
  const PAROU = { sent: 0, failed: 0, stoppedOnNetwork: true, heldByServer: false }
  const ENVIOU = { sent: 1, failed: 0, stoppedOnNetwork: false, heldByServer: false }
  let r: TestRenderer.ReactTestRenderer | undefined

  beforeEach(() => {
    jest.useFakeTimers()
    drain.mockReset()
    mockAuth = as('t', 'a')
  })
  afterEach(() => {
    if (r) act(() => r!.unmount())
    r = undefined
    onlineManager.setOnline(true)
    jest.useRealTimers()
    drain.mockReset().mockResolvedValue({ sent: 0, failed: 0, stoppedOnNetwork: false, heldByServer: false })
  })

  async function montar() {
    await act(async () => {
      r = TestRenderer.create(<Probe />)
    })
  }
  /** Avança o relógio e deixa as promessas da drenagem resolverem. */
  async function passar(ms: number) {
    await act(async () => {
      jest.advanceTimersByTime(ms)
    })
  }

  it('as esperas crescem até 60 s e ficam em 60 s', () => {
    expect([0, 1, 2, 3, 4, 5, 9].map(esperaDaTentativa)).toEqual([5000, 10000, 20000, 40000, 60000, 60000, 60000])
  })

  it('parou por rede com o aparelho online: tenta de novo sozinha, com espera crescente', async () => {
    drain.mockResolvedValue(PAROU)
    await montar()
    expect(drain).toHaveBeenCalledTimes(1)

    await passar(4_999)
    expect(drain).toHaveBeenCalledTimes(1)
    await passar(1)
    expect(drain).toHaveBeenCalledTimes(2)

    await passar(9_999)
    expect(drain).toHaveBeenCalledTimes(2)
    await passar(1)
    expect(drain).toHaveBeenCalledTimes(3)
  })

  it('a fila esvaziou: para de agendar', async () => {
    drain.mockResolvedValueOnce(PAROU).mockResolvedValue(ENVIOU)
    await montar()
    await passar(5_000)
    expect(drain).toHaveBeenCalledTimes(2)

    await passar(120_000)
    expect(drain).toHaveBeenCalledTimes(2)
  })

  it('um envio passou antes de parar de novo: a espera volta para 5 s', async () => {
    drain
      .mockResolvedValueOnce(PAROU)
      .mockResolvedValueOnce(PAROU)
      .mockResolvedValueOnce({ sent: 2, failed: 0, stoppedOnNetwork: true, heldByServer: false })
      .mockResolvedValue(PAROU)
    await montar()
    await passar(5_000)
    await passar(10_000)
    expect(drain).toHaveBeenCalledTimes(3)

    await passar(5_000)
    expect(drain).toHaveBeenCalledTimes(4)
  })

  it('parou por rede e o aparelho ficou sem rede: não agenda (quem drena é a rede voltando)', async () => {
    drain.mockImplementation(async () => {
      onlineManager.setOnline(false)
      return PAROU
    })
    await montar()
    expect(drain).toHaveBeenCalledTimes(1)
    await passar(120_000)
    expect(drain).toHaveBeenCalledTimes(1)
  })

  it('sem rede não tenta: nem ao abrir, nem a cada ação enfileirada', async () => {
    // No aparelho em 18/12/2026, cada ação feita offline disparava uma drenagem que falhava na hora e somava uma
    // tentativa ao primeiro item da fila (13 vezes numa rota).
    onlineManager.setOnline(false)
    await montar()
    await act(async () => {
      requestOutboxDrain()
      requestOutboxDrain()
    })
    await passar(120_000)
    expect(drain).not.toHaveBeenCalled()
  })

  it('a rede voltando pelo onlineManager drena (também quando a reconferência corrige um "sem rede" errado)', async () => {
    drain.mockResolvedValue(ENVIOU)
    onlineManager.setOnline(false)
    await montar()
    expect(drain).not.toHaveBeenCalled()
    await act(async () => {
      onlineManager.setOnline(true)
    })
    expect(drain).toHaveBeenCalledTimes(1)
  })

  it('um pedido de drenagem durante a espera não deixa duas tentativas agendadas', async () => {
    drain.mockResolvedValue(PAROU)
    await montar()
    await act(async () => {
      requestOutboxDrain()
    })
    expect(drain).toHaveBeenCalledTimes(2)

    // A drenagem pedida conta como tentativa: a próxima espera já é de 10 s, e só uma fica agendada.
    await passar(5_000)
    expect(drain).toHaveBeenCalledTimes(2)
    await passar(5_000)
    expect(drain).toHaveBeenCalledTimes(3)
  })

  it('saiu da sessão: a tentativa agendada não dispara', async () => {
    drain.mockResolvedValue(PAROU)
    await montar()
    act(() => r!.unmount())
    r = undefined
    await passar(120_000)
    expect(drain).toHaveBeenCalledTimes(1)
  })

  it('rota presa por 5xx (sem parar por rede): também tenta de novo sozinha, na mesma escada', async () => {
    drain.mockResolvedValue({ sent: 1, failed: 0, stoppedOnNetwork: false, heldByServer: true })
    await montar()
    expect(drain).toHaveBeenCalledTimes(1)
    await passar(5_000)
    expect(drain).toHaveBeenCalledTimes(2)

    // Sem envio que passe, a espera cresce como na parada por rede.
    drain.mockResolvedValue({ sent: 0, failed: 0, stoppedOnNetwork: false, heldByServer: true })
    await passar(5_000)
    expect(drain).toHaveBeenCalledTimes(3)
    await passar(9_999)
    expect(drain).toHaveBeenCalledTimes(3)
    await passar(1)
    expect(drain).toHaveBeenCalledTimes(4)
  })
})
