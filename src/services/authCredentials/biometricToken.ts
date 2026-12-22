import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

/**
 * O segredo que a digital libera: o refresh token (offline) de uma sessão da conta, guardado num item próprio do
 * SecureStore com `requireAuthentication`. O sistema só entrega o valor depois da biometria; o app nunca guarda a
 * senha para reenviar ao `/auth/login`.
 *
 * Item único, sem os pedaços do `StorageSecurity`: cada leitura de pedaço pediria a digital de novo, e o conteúdo
 * (~800 bytes) cabe no teto de 2048 de um item.
 *
 * `keychainService` próprio: a doc do expo-secure-store avisa que `requireAuthentication` só funciona por inteiro
 * com uma chave criada para isso, que não serve junto com a usada pelos itens sem autenticação.
 */
const KEYCHAIN_SERVICE = 'agility-biometric-token';
const PROMPT = 'Confirme a digital para entrar';

export interface BiometricSecret {
    refreshToken: string;
    /** Empresa da sessão: o `/auth/refresh-token` a recebe como `companyId`, como no refresh da sessão. */
    tenantId?: string;
}

/**
 * `ok`: a digital passou e o segredo veio.
 * `missing`: não há segredo legível. O sistema invalida a chave quando a biometria do aparelho muda (digital nova) e
 *   aí o expo devolve `null`, como se não houvesse item; também cobre conteúdo ilegível.
 * `cancelled`: o prompt falhou sem dizer nada sobre o segredo (cancelou, bloqueio por tentativas, sem hardware).
 *   O segredo continua valendo para a próxima vez.
 */
export type BiometricReadResult =
    | { status: 'ok'; secret: BiometricSecret }
    | { status: 'missing' }
    | { status: 'cancelled' };

const options = (): SecureStore.SecureStoreOptions => ({
    requireAuthentication: true,
    authenticationPrompt: PROMPT,
    keychainService: KEYCHAIN_SERVICE,
});

/**
 * Chave por conta, sem o e-mail/CPF em claro (o nome da chave fica visível no armazenamento do app). O SecureStore só
 * aceita letras, números, `.`, `-` e `_` na chave.
 */
export async function biometricTokenKey(username: string): Promise<string> {
    const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, username.trim().toLowerCase());
    return `BiometricToken.${hash.slice(0, 16)}`;
}

/** O aparelho tem biometria forte cadastrada. Sem ela (e na web) o login pela digital nem é oferecido. */
export function canUseBiometricToken(): boolean {
    try {
        return SecureStore.canUseBiometricAuthentication();
    } catch {
        return false;
    }
}

/** No Android gravar também pede a digital (toda operação com a chave exige autenticação); no iOS, só a leitura. */
export async function saveBiometricToken(username: string, secret: BiometricSecret): Promise<void> {
    const value: BiometricSecret = { refreshToken: secret.refreshToken, ...(secret.tenantId ? { tenantId: secret.tenantId } : {}) };
    await SecureStore.setItemAsync(await biometricTokenKey(username), JSON.stringify(value), options());
}

function parseSecret(raw: string): BiometricSecret | null {
    try {
        const parsed = JSON.parse(raw) as Partial<BiometricSecret> | null;
        if (!parsed || typeof parsed.refreshToken !== 'string' || parsed.refreshToken === '') return null;
        return { refreshToken: parsed.refreshToken, ...(typeof parsed.tenantId === 'string' ? { tenantId: parsed.tenantId } : {}) };
    } catch {
        return null;
    }
}

/** Mostra o prompt do sistema. Nunca lança. */
export async function readBiometricToken(username: string): Promise<BiometricReadResult> {
    let raw: string | null;
    try {
        raw = await SecureStore.getItemAsync(await biometricTokenKey(username), options());
    } catch {
        return { status: 'cancelled' };
    }
    const secret = raw ? parseSecret(raw) : null;
    return secret ? { status: 'ok', secret } : { status: 'missing' };
}

/** Apagar não pede a digital. Nunca lança: o que importa para o motorista é a conta seguir sem o segredo. */
export async function deleteBiometricToken(username: string): Promise<void> {
    try {
        await SecureStore.deleteItemAsync(await biometricTokenKey(username), { keychainService: KEYCHAIN_SERVICE });
    } catch {
        // item que já não existe ou armazenamento indisponível: nada a fazer
    }
}

/**
 * Depois de um login com senha (ou da última entrada de uma conta antiga pela senha guardada): se a conta ligou a
 * digital e ainda não tem o segredo, grava o refresh token da sessão nova. Cobre a migração da conta antiga e a
 * volta depois de a chave ter sido invalidada ou recusada. Conta que já tem o segredo não grava de novo: no Android
 * cada gravação pede a digital, e o segredo antigo continua valendo (mesma sessão offline, sem rotação).
 *
 * Devolve a conta com `hasBiometricToken` atualizado; nunca lança. Se a gravação falhar (cancelou o prompt), a
 * digital fica ligada e pendente até o próximo login com senha.
 */
export async function ensureBiometricToken<T extends { username: string; allowsBiometrics?: boolean; hasBiometricToken?: boolean }>(
    account: T,
    session: { refreshToken?: string; tenantId?: string } | null | undefined,
): Promise<T> {
    if (account.allowsBiometrics !== true || account.hasBiometricToken === true) return account;
    if (!session?.refreshToken || !canUseBiometricToken()) return { ...account, hasBiometricToken: false };
    try {
        await saveBiometricToken(account.username, { refreshToken: session.refreshToken, tenantId: session.tenantId });
        return { ...account, hasBiometricToken: true };
    } catch {
        return { ...account, hasBiometricToken: false };
    }
}
