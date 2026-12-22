import { UserCredentials } from '@/services/userAuthInfo/UserAuthInfoType';

/**
 * Decisoes de biometria sao POR CONTA. Antes, o login lia a preferencia (e o
 * nome) de `userCredentialsCurrent` — que, ao adicionar/trocar de conta, ainda
 * e a conta ANTERIOR. Uma conta nova nascia herdando a digital de outra pessoa,
 * sem nunca ter perguntado.
 */

function sameUser(a?: string | null, b?: string | null): boolean {
    if (!a || !b) return false;
    return a.trim().toLowerCase() === b.trim().toLowerCase();
}

interface ResolveParams {
    username: string;
    /** Contas ja salvas no aparelho. */
    savedList: UserCredentials[] | null;
    profileName?: string | null;
    profileAlias?: string | null;
}

/**
 * Monta o registro a salvar apos um login bem-sucedido, buscando a preferencia
 * na propria conta que esta entrando. Conta desconhecida fica com
 * `allowsBiometrics: undefined` — o _layout entao leva o motorista para a tela
 * de escolha em vez de decidir por ele.
 *
 * Sem senha: ela nao e mais guardada (a digital libera um token, `biometricToken`).
 * `hasBiometricToken` vem da propria conta; quem grava o segredo depois do login
 * e `ensureBiometricToken`.
 */
export function resolveCredentialsToSave({
    username,
    savedList,
    profileName,
    profileAlias,
}: ResolveParams): UserCredentials {
    const previous = savedList?.find((saved) => sameUser(saved.username, username));

    return {
        username: username.trim(),
        name: profileName || previous?.name || '',
        alias: profileAlias || previous?.alias || '',
        allowsBiometrics: previous?.allowsBiometrics,
        ...(previous?.hasBiometricToken !== undefined ? { hasBiometricToken: previous.hasBiometricToken } : {}),
    };
}

/**
 * A conta atual com a senha de antes, se a conta ainda a tiver guardada (gravada
 * quando a digital reenviava a senha). Procura também na lista: trocar de conta
 * regrava o "current" sem a senha, mas a lista ainda a tem ate essa conta entrar.
 */
export function withLegacyPassword(
    current: UserCredentials | null,
    savedList: UserCredentials[] | null,
): UserCredentials | null {
    if (!current || current.password) return current;
    const password = savedList?.find((saved) => sameUser(saved.username, current.username))?.password;
    return password ? { ...current, password } : current;
}

interface PromptParams {
    isLoadingCredentials: boolean;
    deviceId?: string | null;
    current: UserCredentials | null;
    /** Usuario para o qual a digital ja foi oferecida nesta sessao. */
    attemptedFor: string | null;
}

/**
 * A oferta da digital e amarrada ao usuario, e nao a uma flag booleana de
 * "ja tentei" — senao, depois de trocar de conta, a conta nova com biometria
 * ativa nunca era oferecida e o motorista era obrigado a digitar a senha.
 *
 * Oferece com o segredo gravado (`hasBiometricToken`) ou, na conta antiga, com a
 * senha guardada: e a ultima entrada por ela, que troca a senha pelo segredo.
 */
export function shouldPromptBiometric({
    isLoadingCredentials,
    deviceId,
    current,
    attemptedFor,
}: PromptParams): boolean {
    if (isLoadingCredentials) return false;
    if (!deviceId) return false;
    if (!current?.allowsBiometrics) return false;
    if (!current.hasBiometricToken && !current.password) return false;
    if (sameUser(attemptedFor, current.username)) return false;

    return true;
}

/**
 * A conta LIGOU a biometria, mas ainda não dá para oferecê-la: não há o segredo
 * da digital (nem a senha de uma conta antiga).
 *
 * Acontece quando o prompt da gravação foi cancelado, quando o sistema invalidou
 * a chave (digital nova cadastrada) ou quando o servidor recusou o token. O
 * próximo login com senha grava o segredo de novo (`ensureBiometricToken`).
 *
 * Existe para a tela poder DIZER isso. Sem essa distinção o toggle mostrava
 * "Ativado", a digital nunca era oferecida, e o motorista não tinha como
 * descobrir por quê.
 */
export function isBiometricPendingNextLogin(current?: UserCredentials | null): boolean {
    if (!current?.allowsBiometrics) return false;
    return !current.hasBiometricToken && !current.password;
}
