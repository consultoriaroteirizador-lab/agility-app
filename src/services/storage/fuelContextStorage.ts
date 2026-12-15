import type { FuelEntryContext } from '@/domain/agility/fuelEntry/dto/types'

import { storage } from './storage'

/**
 * Espelho local do contexto do abastecimento (placa, combustível, último odômetro), por dono.
 * Sem rede, a tela Abastecer abre com ele em vez do painel de erro.
 */
const KEY_PREFIX = 'fuel-context:cache'

function mirrorKey(owner: string): string {
    return `${KEY_PREFIX}:${owner}`
}

export async function saveFuelContextMirror(owner: string, ctx: FuelEntryContext): Promise<void> {
    try {
        await storage.setItem(mirrorKey(owner), ctx)
    } catch {
        // best-effort
    }
}

export async function loadFuelContextMirror(owner: string): Promise<FuelEntryContext | null> {
    try {
        return await storage.getItem<FuelEntryContext>(mirrorKey(owner))
    } catch {
        return null
    }
}
