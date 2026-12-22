import { StorageSecurity } from "../storage/implementation/StorageSecurity";
import { UserCredentials } from "../userAuthInfo/UserAuthInfoType";



const USER_CREDENTIALS_KEY = 'UserCredentialsAgilityApp';
const USER_CREDENTIALS_CURRENT_KEY = 'UserCredentialsCurrentAgilityApp';

/**
 * A senha nunca é gravada. A digital libera um refresh token guardado com `requireAuthentication`
 * (`biometricToken`), não a senha para reenviar ao `/auth/login`.
 *
 * A poda mora aqui, no ponto de gravação, e não em cada chamador: todo caminho de escrita (login, tela de escolha,
 * toggle do menu) passa por `setCurrent`/`setInAll`, então nenhum caller novo consegue gravar a senha. A conta que
 * entra é regravada sem ela; outra conta do aparelho ainda com a senha de antes (gravada quando a digital a
 * reenviava) só a perde quando entrar, porque é com ela que essa conta entra uma última vez e troca pelo segredo.
 */
function stripPassword(uc: UserCredentials): UserCredentials {
    const { password: _password, ...withoutPassword } = uc;
    return withoutPassword;
}


async function setInAll(uc: UserCredentials): Promise<void> {
    let existingCredentials = await getAll();
    const toPersist = stripPassword(uc);

    if (existingCredentials) {
        const userIndex = existingCredentials.findIndex((cred) => cred.username === uc.username);

        if (userIndex !== -1) {
            existingCredentials[userIndex] = toPersist;
        } else {
            existingCredentials.push(toPersist);
        }
    } else {
        existingCredentials = [toPersist];
    }

    await StorageSecurity.setItem(USER_CREDENTIALS_KEY, existingCredentials);
}


async function setCurrent(uc: UserCredentials): Promise<void> {
    await StorageSecurity.setItem(USER_CREDENTIALS_CURRENT_KEY, stripPassword(uc))
}

async function getCurrent(): Promise<UserCredentials | null> {
    try {
        const userCredentials = await StorageSecurity.getItem<UserCredentials>(USER_CREDENTIALS_CURRENT_KEY);
        return userCredentials;
    } catch {
        throw Error("Erro ao buscar UserCredentials")
    }
}


async function getAll(): Promise<UserCredentials[] | null> {
    try {
        const uc = await StorageSecurity.getItem<UserCredentials[]>(USER_CREDENTIALS_KEY);
        return uc;
    } catch {
        throw Error("Erro ao buscar UserCredentials")
    }
}

async function remove(uc: UserCredentials): Promise<void> {
    const existingCredentials = await getAll();

    if (!existingCredentials) return;

    const userIndex = existingCredentials.findIndex((cred) => cred.username === uc.username);
    if (userIndex === -1) return;

    existingCredentials.splice(userIndex, 1);

    await StorageSecurity.setItem(USER_CREDENTIALS_KEY, existingCredentials);
}

async function removeCurrent(): Promise<void> {
    await StorageSecurity.removeItem(USER_CREDENTIALS_CURRENT_KEY)
}

export const userCredentialsStorage = { setInAll, getAll, remove, setCurrent, getCurrent, removeCurrent }
