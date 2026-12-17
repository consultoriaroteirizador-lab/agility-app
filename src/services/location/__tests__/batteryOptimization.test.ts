import {
  BATTERY_PROMPT,
  offerBatteryOptimizationExemption,
  resetBatteryPromptForTests,
  type BatteryOptimizationDeps,
} from '../batteryOptimization'

jest.mock('react-native-background-geolocation', () => ({ __esModule: true, default: { deviceSettings: {} } }))

function deps(overrides: Partial<BatteryOptimizationDeps> = {}): BatteryOptimizationDeps & Record<string, jest.Mock> {
  return {
    isAndroid: true,
    isIgnoring: jest.fn().mockResolvedValue(false),
    request: jest.fn().mockResolvedValue({ action: 'IGNORE_BATTERY_OPTIMIZATIONS', seen: false }),
    confirm: jest.fn().mockResolvedValue(true),
    show: jest.fn().mockResolvedValue(true),
    ...overrides,
  } as BatteryOptimizationDeps & Record<string, jest.Mock>
}

beforeEach(() => resetBatteryPromptForTests())

describe('offerBatteryOptimizationExemption', () => {
  it('explica e, se o motorista aceita, abre a tela do sistema com a ação pedida', async () => {
    const d = deps()

    expect(await offerBatteryOptimizationExemption(d)).toBe('shown')

    expect(d.confirm).toHaveBeenCalledWith(BATTERY_PROMPT)
    // O SDK 5.0.3 quebra em `deviceSettings.show(request)` (usa `args`, que não existe): a chamada vai direto ao nativo.
    expect(d.show).toHaveBeenCalledWith({ action: 'IGNORE_BATTERY_OPTIMIZATIONS' })
  })

  it('"Agora não" não abre a tela e não pergunta de novo na mesma sessão', async () => {
    const d = deps({ confirm: jest.fn().mockResolvedValue(false) })

    expect(await offerBatteryOptimizationExemption(d)).toBe('declined')
    expect(await offerBatteryOptimizationExemption(d)).toBe('skipped')

    expect(d.show).not.toHaveBeenCalled()
    expect(d.confirm).toHaveBeenCalledTimes(1)
  })

  it('app já isento: não pergunta', async () => {
    const d = deps({ isIgnoring: jest.fn().mockResolvedValue(true) })

    expect(await offerBatteryOptimizationExemption(d)).toBe('already')
    expect(d.confirm).not.toHaveBeenCalled()
  })

  it('tela já mostrada antes (o SDK guarda): não pergunta de novo', async () => {
    const d = deps({ request: jest.fn().mockResolvedValue({ action: 'IGNORE_BATTERY_OPTIMIZATIONS', seen: true }) })

    expect(await offerBatteryOptimizationExemption(d)).toBe('already')
    expect(d.confirm).not.toHaveBeenCalled()
  })

  it('fora do Android não faz nada', async () => {
    const d = deps({ isAndroid: false })

    expect(await offerBatteryOptimizationExemption(d)).toBe('skipped')
    expect(d.isIgnoring).not.toHaveBeenCalled()
  })

  it('aparelho sem essa tela: falha vira resultado, não exceção', async () => {
    const d = deps({ request: jest.fn().mockRejectedValue(new Error('Failed to find IGNORE_BATTERY_OPTIMIZATIONS screen')) })

    expect(await offerBatteryOptimizationExemption(d)).toBe('failed')
  })

  it('duas chamadas juntas (boot com start repetido) mostram um diálogo só', async () => {
    const d = deps()

    await Promise.all([offerBatteryOptimizationExemption(d), offerBatteryOptimizationExemption(d)])

    expect(d.confirm).toHaveBeenCalledTimes(1)
  })
})
