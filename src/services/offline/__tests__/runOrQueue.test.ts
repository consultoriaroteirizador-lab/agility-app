import { onlineManager } from '@tanstack/react-query'

import { aguardarNoMaximo, avisarSeSemInternet, runOrQueue, SO_COM_INTERNET, uriNoAparelho } from '../runOrQueue'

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
