/**
 * Dígito verificador de Damm (H. M. Damm, 2004): quasigrupo 10x10 anti-simétrico
 * que detecta 100% dos erros de um dígito e de troca de dois dígitos vizinhos.
 * O app confere o código digitado offline só pela forma (sem saber o código).
 */
const DAMM_TABLE: readonly (readonly number[])[] = [
    [0, 3, 1, 7, 5, 9, 8, 6, 4, 2],
    [7, 0, 9, 2, 1, 5, 4, 8, 6, 3],
    [4, 2, 0, 6, 8, 7, 1, 3, 5, 9],
    [1, 7, 5, 0, 9, 8, 3, 4, 2, 6],
    [6, 1, 2, 3, 0, 4, 5, 9, 7, 8],
    [3, 6, 7, 4, 2, 0, 9, 5, 8, 1],
    [5, 8, 6, 9, 7, 2, 0, 1, 3, 4],
    [8, 9, 4, 5, 3, 6, 2, 0, 1, 7],
    [9, 4, 3, 8, 6, 1, 7, 2, 0, 5],
    [2, 5, 8, 1, 4, 3, 6, 7, 9, 0],
];

function interim(digits: string): number {
    let acc = 0;
    for (const ch of digits) {
        acc = DAMM_TABLE[acc][Number(ch)];
    }
    return acc;
}

/** Dígito verificador (um caractere) de uma string só de dígitos. */
export function dammCheckDigit(digits: string): string {
    if (!/^\d*$/.test(digits)) {
        throw new Error('dammCheckDigit: só aceita dígitos');
    }
    return String(interim(digits));
}

/** `true` se `code` (dígitos + verificador no fim) é válido. */
export function isValidDamm(code: string): boolean {
    return /^\d{2,}$/.test(code) && interim(code) === 0;
}
