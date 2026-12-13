import * as Location from 'expo-location';

import { CapturedCoords, getCurrentCoords } from '@/services/location/getCurrentCoords';

/** Idade máxima da última posição conhecida aceita para o carimbo (2 min). */
const ULTIMA_POSICAO_MAX_AGE_MS = 120000;

/**
 * Posição para o carimbo da foto: a atual (best-effort, 5 s) ou, se não veio,
 * a última conhecida de até 2 min. NUNCA lança; sem posição devolve `null` e a
 * foto segue com "GPS indisponível". Não pede permissão: `getCurrentCoords` já pediu.
 */
export async function getStampCoords(): Promise<CapturedCoords | null> {
    const atual = await getCurrentCoords();
    if (atual) {
        return atual;
    }

    try {
        const ultima = await Location.getLastKnownPositionAsync({ maxAge: ULTIMA_POSICAO_MAX_AGE_MS });
        if (!ultima) {
            return null;
        }
        const { latitude, longitude, accuracy } = ultima.coords;
        return typeof accuracy === 'number' ? { latitude, longitude, accuracy } : { latitude, longitude };
    } catch {
        return null;
    }
}
