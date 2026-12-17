/**
 * As credenciais do Keycloak (access + refresh token) passam de 2048 bytes. O expo-secure-store avisa que
 * acima disso o valor "pode não ser gravado" e que uma versão futura vai lançar erro: o login sumiria.
 * O StorageSecurity guarda em pedaços e continua lendo o formato antigo (um item só).
 */

import * as SecureStore from 'expo-secure-store'

import { SECURE_VALUE_MAX_BYTES, StorageSecurity } from '../StorageSecurity'

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>()
  return {
    __store: store,
    getItemAsync: jest.fn(async (key: string) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => {
      store.set(key, value)
    }),
    deleteItemAsync: jest.fn(async (key: string) => {
      store.delete(key)
    }),
  }
})

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store
const bytes = (s: string) => Buffer.byteLength(s, 'utf8')

const tokenGrande = { accessToken: 'a'.repeat(1600), refreshToken: 'r'.repeat(1200), nome: 'João' }

beforeEach(() => {
  store.clear()
  jest.clearAllMocks()
})

describe('StorageSecurity', () => {
  it('valor pequeno fica num item só, como antes', async () => {
    await StorageSecurity.setItem('k', { a: 1 })

    expect([...store.keys()]).toEqual(['k'])
    expect(await StorageSecurity.getItem('k')).toEqual({ a: 1 })
  })

  it('valor grande é gravado em pedaços dentro do limite e lido de volta inteiro', async () => {
    await StorageSecurity.setItem('auth', tokenGrande)

    for (const value of store.values()) expect(bytes(value)).toBeLessThanOrEqual(SECURE_VALUE_MAX_BYTES)
    expect(store.size).toBeGreaterThan(1)
    expect(await StorageSecurity.getItem('auth')).toEqual(tokenGrande)
  })

  it('acentos não estouram o limite (conta bytes, não caracteres)', async () => {
    const valor = { texto: 'ação'.repeat(900) }

    await StorageSecurity.setItem('k', valor)

    for (const value of store.values()) expect(bytes(value)).toBeLessThanOrEqual(SECURE_VALUE_MAX_BYTES)
    expect(await StorageSecurity.getItem('k')).toEqual(valor)
  })

  it('lê o formato antigo, gravado num item só (quem já está logado não cai)', async () => {
    store.set('auth', JSON.stringify(tokenGrande))

    expect(await StorageSecurity.getItem('auth')).toEqual(tokenGrande)
  })

  it('regravar menor apaga os pedaços que sobraram', async () => {
    await StorageSecurity.setItem('auth', tokenGrande)
    await StorageSecurity.setItem('auth', { a: 1 })

    expect([...store.keys()]).toEqual(['auth'])
    expect(await StorageSecurity.getItem('auth')).toEqual({ a: 1 })
  })

  it('remover apaga todos os pedaços', async () => {
    await StorageSecurity.setItem('auth', tokenGrande)
    await StorageSecurity.removeItem('auth')

    expect(store.size).toBe(0)
    expect(await StorageSecurity.getItem('auth')).toBeNull()
  })

  it('pedaço faltando devolve null em vez de um JSON cortado', async () => {
    await StorageSecurity.setItem('auth', tokenGrande)
    store.delete('auth.part.1')

    expect(await StorageSecurity.getItem('auth')).toBeNull()
  })
})
