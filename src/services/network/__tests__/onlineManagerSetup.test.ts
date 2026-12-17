import { QueryClient, QueryObserver, onlineManager } from '@tanstack/react-query'

import { reconferirRede, setupOnlineManager } from '../onlineManagerSetup'

const mockRemove = jest.fn()
let mockListener: ((s: { isConnected?: boolean }) => void) | undefined
let mockInitial: { isConnected?: boolean } = { isConnected: true }
jest.mock('expo-network', () => ({
  getNetworkStateAsync: jest.fn(() => Promise.resolve(mockInitial)),
  addNetworkStateListener: jest.fn((cb: (s: { isConnected?: boolean }) => void) => {
    mockListener = cb
    return { remove: mockRemove }
  }),
}))

describe('setupOnlineManager', () => {
  afterEach(() => {
    mockListener = undefined
    mockRemove.mockClear()
    onlineManager.setOnline(true)
    mockInitial = { isConnected: true }
  })

  it('app aberto sem rede começa offline: lê o estado inicial', async () => {
    mockInitial = { isConnected: false }
    setupOnlineManager()
    const unsubscribe = onlineManager.subscribe(() => undefined)
    await new Promise(r => setTimeout(r, 0))
    expect(onlineManager.isOnline()).toBe(false)
    unsubscribe()
  })

  it('repassa o estado da rede ao onlineManager e devolve a remoção do listener', () => {
    setupOnlineManager()
    const unsubscribe = onlineManager.subscribe(() => undefined)
    expect(mockListener).toBeDefined()

    mockListener!({ isConnected: false })
    expect(onlineManager.isOnline()).toBe(false)
    mockListener!({ isConnected: true })
    expect(onlineManager.isOnline()).toBe(true)
    mockListener!({})
    expect(onlineManager.isOnline()).toBe(false)

    unsubscribe()
    expect(mockRemove).toHaveBeenCalled()
  })

  it('sem rede, query pausa em vez de dar erro e mutation continua falhando na hora', async () => {
    setupOnlineManager()
    const unsubscribe = onlineManager.subscribe(() => undefined)
    await new Promise(r => setTimeout(r, 0)) // leitura inicial assentou
    mockListener!({ isConnected: false })

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, networkMode: 'always', gcTime: Infinity } },
    })
    client.mount()
    const queryFn = jest.fn().mockResolvedValue('ok')
    const observer = new QueryObserver(client, { queryKey: ['x'], queryFn, refetchOnReconnect: true })
    const stopObserving = observer.subscribe(() => undefined)
    await new Promise(r => setTimeout(r, 20))
    expect(observer.getCurrentResult().fetchStatus).toBe('paused')
    expect(observer.getCurrentResult().status).toBe('pending')
    expect(queryFn).not.toHaveBeenCalled()

    await expect(
      client
        .getMutationCache()
        .build(client, {
          mutationFn: () => Promise.reject(new Error('Network Error')),
          ...client.getDefaultOptions().mutations,
        })
        .execute(undefined),
    ).rejects.toThrow('Network Error')

    mockListener!({ isConnected: true })
    await new Promise(r => setTimeout(r, 50))
    expect(queryFn).toHaveBeenCalled()

    stopObserving()
    unsubscribe()
    client.unmount()
    client.clear()
  })
})

describe('releitura da rede (o aviso do Android pode chegar com o estado velho)', () => {
  afterEach(() => {
    jest.useRealTimers()
    mockListener = undefined
    onlineManager.setOnline(true)
    mockInitial = { isConnected: true }
  })

  it('modo avião: o último aviso diz "conectado", a releitura corrige para offline', async () => {
    jest.useFakeTimers()
    setupOnlineManager()
    const unsubscribe = onlineManager.subscribe(() => undefined)
    await Promise.resolve()

    // O aviso chega lendo a rede que ainda está caindo.
    mockListener!({ isConnected: true })
    expect(onlineManager.isOnline()).toBe(true)

    // Logo depois o Android já não tem rede ativa.
    mockInitial = { isConnected: false }
    jest.advanceTimersByTime(1_500)
    await Promise.resolve()
    await Promise.resolve()
    expect(onlineManager.isOnline()).toBe(false)
    unsubscribe()
  })

  it('reconferirRede lê de novo e aplica', async () => {
    setupOnlineManager()
    const unsubscribe = onlineManager.subscribe(() => undefined)
    await new Promise(r => setTimeout(r, 0))
    expect(onlineManager.isOnline()).toBe(true)

    mockInitial = { isConnected: false }
    reconferirRede()
    await new Promise(r => setTimeout(r, 0))
    expect(onlineManager.isOnline()).toBe(false)
    unsubscribe()
  })

  it('sem ninguém escutando, reconferirRede não faz nada', () => {
    expect(() => reconferirRede()).not.toThrow()
  })
})
