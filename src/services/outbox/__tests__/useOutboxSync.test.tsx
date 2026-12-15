import React from 'react'

import TestRenderer, { act } from 'react-test-renderer'

import { drainOutbox } from '../drainOutbox'
import { createMemoryOutboxStore } from '../memoryOutboxStore'
import { requestOutboxDrain } from '../outboxEvents'
import { useOutboxSync } from '../useOutboxSync'

jest.mock('../drainOutbox', () => ({ drainOutbox: jest.fn().mockResolvedValue({ sent: 0, failed: 0, stoppedOnNetwork: false }) }))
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
