import { onlineManager } from '@tanstack/react-query'

import { logDeFalha } from '../logDeFalha'

describe('logDeFalha', () => {
  let log: jest.SpyInstance
  let error: jest.SpyInstance

  beforeEach(() => {
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined)
    error = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    onlineManager.setOnline(true)
  })
  afterEach(() => {
    log.mockRestore()
    error.mockRestore()
    onlineManager.setOnline(true)
  })

  it('sem internet, a falha do socket vai só para o log (sem LogBox)', () => {
    onlineManager.setOnline(false)
    logDeFalha('[Socket] Erro de conexão:', new Error('websocket error'))
    expect(log).toHaveBeenCalledWith('[Socket] Erro de conexão:', 'websocket error')
    expect(error).not.toHaveBeenCalled()
  })

  it('busca sem resposta do servidor (AU-000) vai só para o log, mesmo com o aparelho dizendo que tem rede', () => {
    logDeFalha('[Busca] Falhou:', { error: { code: 'AU-000' } })
    expect(log).toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it('com internet e resposta do servidor continua erro', () => {
    logDeFalha('[Socket] Erro do servidor:', new Error('Não autorizado'))
    expect(error).toHaveBeenCalledWith('[Socket] Erro do servidor:', 'Não autorizado')
    expect(log).not.toHaveBeenCalled()
  })

  it.each(['websocket error', 'xhr poll error', 'timeout', 'transport close'])(
    'falha de transporte do socket ("%s") vai só para o log, mesmo com o aparelho dizendo que tem rede',
    msg => {
      logDeFalha('[Socket] Erro de conexão:', new Error(msg))
      expect(log).toHaveBeenCalled()
      expect(error).not.toHaveBeenCalled()
    },
  )
})
