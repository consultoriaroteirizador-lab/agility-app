import * as SecureStore from 'expo-secure-store';

import { Storage } from '../storage';

/**
 * Teto por item do expo-secure-store (acima disso ele avisa que "pode não gravar" e uma versão futura vai lançar erro).
 * As credenciais do Keycloak (access + refresh token) passam disso; o valor vai em pedaços até este tamanho.
 */
export const SECURE_VALUE_MAX_BYTES = 2048;

/** No item principal, no lugar do JSON: quantos pedaços há. JSON nunca começa com `@`, então não há ambiguidade. */
const CHUNKED_PREFIX = '@chunks:';

const partKey = (key: string, index: number) => `${key}.part.${index}`;

function utf8Bytes(codePoint: number): number {
    if (codePoint < 0x80) return 1;
    if (codePoint < 0x800) return 2;
    if (codePoint < 0x10000) return 3;
    return 4;
}

/** Corta o texto em pedaços de até `maxBytes` em UTF-8, sem partir um caractere no meio. */
function splitByBytes(text: string, maxBytes: number): string[] {
    const parts: string[] = [];
    let current = '';
    let size = 0;
    for (const char of text) {
        const charBytes = utf8Bytes(char.codePointAt(0)!);
        if (size + charBytes > maxBytes) {
            parts.push(current);
            current = '';
            size = 0;
        }
        current += char;
        size += charBytes;
    }
    if (current) parts.push(current);
    return parts;
}

function chunkCount(raw: string | null): number {
    if (!raw?.startsWith(CHUNKED_PREFIX)) return 0;
    const count = Number(raw.slice(CHUNKED_PREFIX.length));
    return Number.isInteger(count) && count > 0 ? count : 0;
}

async function deleteParts(key: string, from: number, to: number): Promise<void> {
    for (let i = from; i < to; i++) await SecureStore.deleteItemAsync(partKey(key, i));
}

export const StorageSecurity: Storage = {
    async getItem<T = unknown>(key: string): Promise<T | null> {
        try {
            const raw = await SecureStore.getItemAsync(key);
            if (!raw) return null;
            const count = chunkCount(raw);
            if (count === 0) return JSON.parse(raw) as T;
            let text = '';
            for (let i = 0; i < count; i++) {
                const part = await SecureStore.getItemAsync(partKey(key, i));
                // Pedaço sumido: devolver null, não um JSON cortado.
                if (part === null) return null;
                text += part;
            }
            return JSON.parse(text) as T;
        } catch (error) {
            console.error("Erro em getItem:", key, error);
            return null;
        }
    },

    async setItem<T>(key: string, value: T): Promise<void> {
        const stringValue = JSON.stringify(value);
        const previousParts = chunkCount(await SecureStore.getItemAsync(key));
        const parts = splitByBytes(stringValue, SECURE_VALUE_MAX_BYTES);
        if (parts.length <= 1) {
            await SecureStore.setItemAsync(key, stringValue);
            await deleteParts(key, 0, previousParts);
            return;
        }
        // Pedaços antes do marcador: até o marcador ser gravado, quem lê ainda vê o valor anterior.
        for (let i = 0; i < parts.length; i++) await SecureStore.setItemAsync(partKey(key, i), parts[i]);
        await SecureStore.setItemAsync(key, `${CHUNKED_PREFIX}${parts.length}`);
        await deleteParts(key, parts.length, previousParts);
    },

    async removeItem(key: string): Promise<void> {
        const previousParts = chunkCount(await SecureStore.getItemAsync(key));
        await SecureStore.deleteItemAsync(key);
        await deleteParts(key, 0, previousParts);
    }
};
