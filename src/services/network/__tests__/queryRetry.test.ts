import { onlineManager, QueryClient } from '@tanstack/react-query'

import { shouldPersistQuery } from '@/services/offline/routePersistPolicy'

import { tentarDeNovoSeCaiuARede } from '../queryRetry'

jest.mock('expo-constants', () => ({ expoConfig: { version: '1' } }))

const erroDeRede = () => ({ success: false, error: { code: 'AU-000', message: 'Sem conexão' } }) as unknown as Error
const erroDeTimeout = () => ({ success: false, error: { code: 'AU-000', message: 'Tempo esgotado', timeout: true } }) as unknown as Error
const erroHttp = (status: number) => ({ success: false, error: { code: 'X', message: 'Erro' }, response: { status } }) as unknown as Error

describe('tentarDeNovoSeCaiuARede', () => {
  it('tenta de novo quando a busca caiu por falta de rede, até 3 vezes', () => {
    expect(tentarDeNovoSeCaiuARede(0, erroDeRede())).toBe(true)
    expect(tentarDeNovoSeCaiuARede(2, erroDeRede())).toBe(true)
    expect(tentarDeNovoSeCaiuARede(3, erroDeRede())).toBe(false)
  })

  it('não tenta de novo em timeout nem em resposta do servidor', () => {
    expect(tentarDeNovoSeCaiuARede(0, erroDeTimeout())).toBe(false)
    expect(tentarDeNovoSeCaiuARede(0, erroHttp(404))).toBe(false)
    expect(tentarDeNovoSeCaiuARede(0, erroHttp(500))).toBe(false)
  })
})

describe('busca em andamento quando a rede cai', () => {
  afterEach(() => onlineManager.setOnline(true))

  it('a rota já carregada fica em sucesso (pausada) e continua gravável; volta a buscar quando a rede volta', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: tentarDeNovoSeCaiuARede, retryDelay: 5, gcTime: Infinity } } })
    const key = ['routings', 'r1']
    qc.mount() // como o QueryClientProvider: é o que retoma a busca pausada quando a rede volta
    qc.setQueryData(key, { result: { id: 'r1', name: 'antiga' } })

    let chamadas = 0
    const queryFn = jest.fn(async () => {
      chamadas += 1
      if (chamadas === 1) {
        // A rede cai com a request no ar.
        onlineManager.setOnline(false)
        throw erroDeRede()
      }
      return { result: { id: 'r1', name: 'nova' } }
    })

    const busca = qc.fetchQuery({ queryKey: key, queryFn, staleTime: 0 })
    await new Promise((r) => setTimeout(r, 50))

    const query = qc.getQueryCache().find({ queryKey: key })!
    expect(query.state.status).toBe('success')
    expect(query.state.fetchStatus).toBe('paused')
    expect(query.state.data).toEqual({ result: { id: 'r1', name: 'antiga' } })
    expect(shouldPersistQuery(query)).toBe(true)

    onlineManager.setOnline(true)
    await expect(busca).resolves.toEqual({ result: { id: 'r1', name: 'nova' } })
    qc.unmount()
    qc.clear()
  })
})
