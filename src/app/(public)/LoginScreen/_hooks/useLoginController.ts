// src/screens/Login/hooks/useLoginController.ts
import { useCallback, useEffect, useRef, useState } from 'react';

import * as LocalAuthentication from 'expo-local-authentication';

import { authService } from '@/domain/Auth/authService';
import { AuthRequest } from '@/domain/Auth/authType';
import { firstAccessFromLoginError, loginErrorMessage, setPendingFirstAccess } from '@/domain/Auth/firstAccess';
import { useAuthSignIn } from '@/domain/Auth/useCases/useAuthSignIn';
import { FormLoginSchema } from '@/formValidate/formLoginSchema';
import { goFirstAccessPasswordScreen } from '@/routes/routesService';
import { useAuthCredentialsService, useNotification, useTenantService } from '@/services';
import {
    canUseBiometricToken,
    deleteBiometricToken,
    ensureBiometricToken,
    readBiometricToken,
} from '@/services/authCredentials/biometricToken';
import { refreshRecusado } from '@/services/authCredentials/refreshFailure';
import type { UserCredentials } from '@/services/userAuthInfo/UserAuthInfoType';

import { resolveCredentialsToSave, shouldPromptBiometric, withLegacyPassword } from '../_utils/accountBiometrics';

const DIGITAL_RECUSADA = 'Não foi possível entrar com a digital. Entre com a senha.';
const DIGITAL_SEM_REDE = 'Não foi possível entrar com a digital agora. Verifique a conexão e tente de novo.';

export function useLoginController() {
    const {
        userCredentialsCurrent,
        userCredentialsList,
        isLoading: isLoadingCredentials,
        saveUserCredentials,
        removeUserCredentials,
        saveCredentials,
    } = useAuthCredentialsService();

    const { deviceId } = useNotification();
    const { tenantInfo, saveTenant } = useTenantService();

    const [messageError, setMessageError] = useState<string | undefined>();
    const [showMultipleAccounts, setShowMultipleAccounts] = useState(false);
    const [isEmailField, setIsEmailField] = useState(false);
    const [tenantCode, setTenantCode] = useState<string>('');
    const [email, setEmail] = useState<string>('');

    const [errorTrigger, setErrorTrigger] = useState(0);
    // Guarda o USUARIO para quem a digital ja foi oferecida — nao um booleano.
    // Com booleano, apos trocar de conta a nova nunca recebia a oferta.
    const [biometricAttemptedFor, setBiometricAttemptedFor] = useState<string | null>(null);
    const [isBiometricSigningIn, setIsBiometricSigningIn] = useState(false);

    // Reset biometric flag when deviceId changes
    useEffect(() => {
        if (deviceId) {
            setBiometricAttemptedFor(null);
        }
    }, [deviceId]);

    // Quando as credenciais terminarem de carregar e houver um usuário salvo,
    // garantir que isEmailField seja false para mostrar o card
    useEffect(() => {
        if (isLoadingCredentials) return;

        if (userCredentialsCurrent && userCredentialsList && userCredentialsList.length > 0) {
            setIsEmailField(false);
        }
    }, [isLoadingCredentials, userCredentialsCurrent, userCredentialsList]);

    // Última tentativa de login (usuário e empresa): o onError do mutation não recebe
    // as variáveis, e o primeiro acesso precisa saber quem está entrando.
    const lastSignInRef = useRef<AuthRequest | null>(null);

    const { signIn: signInMutation, isLoading: isLoadingSignIn } = useAuthSignIn({
        onError: (error) => {
            // Senha provisória certa, falta trocar: abre "Defina sua nova senha".
            const firstAccess = firstAccessFromLoginError(error, lastSignInRef.current);
            if (firstAccess) {
                setPendingFirstAccess(firstAccess);
                goFirstAccessPasswordScreen();
                return;
            }
            setMessageError(loginErrorMessage(error));
            setErrorTrigger(Date.now());
        },
        onSuccess: async (data, userAuthFromProfile) => {
            if (__DEV__) console.log('[LoginController] onSuccess chamado');
            if (__DEV__) console.log('[LoginController] userAuthFromProfile:', userAuthFromProfile?.fullname || 'null');

            // Salvar tenant info apos login bem-sucedido
            if (tenantCode) {
                await saveTenant({ tenantCode });
            }

            // Quem entrou: o e-mail digitado ou, no card da conta salva, a própria conta (inclusive a entrada pela
            // senha guardada de uma conta antiga).
            const userEmail = lastSignInRef.current?.emailOrUsername || email || userCredentialsCurrent?.username;

            if (__DEV__) console.log('[LoginController] userEmail:', userEmail);

            if (userEmail) {
                // A preferencia de biometria (e o nome) vem da PROPRIA conta que
                // esta entrando — nunca de userCredentialsCurrent, que ao trocar
                // ou adicionar conta ainda aponta para a conta anterior.
                // Conta desconhecida fica com allowsBiometrics undefined e o
                // _layout leva para RegisterAllowsBiometricScreen.
                const credentialsToSave = resolveCredentialsToSave({
                    username: userEmail,
                    savedList: userCredentialsList,
                    profileName: userAuthFromProfile?.fullname,
                    profileAlias: userAuthFromProfile?.nickname,
                });

                if (__DEV__) console.log('[LoginController] allowsBiometrics:', credentialsToSave.allowsBiometrics);
                if (__DEV__) console.log('[LoginController] userName:', credentialsToSave.name);

                // Digital ligada e sem o segredo (conta antiga que entrou pela senha guardada, chave invalidada,
                // token recusado): grava o refresh token desta sessão. A senha sai do aparelho na mesma gravação.
                await saveUserCredentials(await ensureBiometricToken(credentialsToSave, data.result));
            }

            // NÃO navegar aqui - deixar o _layout.tsx fazer a navegação
            // baseado no estado de authCredentials e userCredentialsCurrent.allowsBiometrics
        },
    });

    // Mesma identidade do `signIn` de antes (segue o do useAuthSignIn): o efeito da
    // biometria, que depende dele, roda nas mesmas vezes que rodava.
    const signIn = useCallback((request: AuthRequest) => {
        lastSignInRef.current = request;
        signInMutation(request);
    }, [signInMutation]);

    /**
     * Login pela digital: o sistema só entrega o segredo da conta depois da biometria, e ele renova a sessão no
     * `/auth/refresh-token`. Recusa do servidor (token revogado, sessão offline vencida) apaga o segredo; sem rede
     * ou 5xx, ele fica para a próxima. Nos dois casos o motorista segue no formulário de senha.
     */
    const signInWithBiometricToken = useCallback(async (account: UserCredentials) => {
        if (!canUseBiometricToken()) return;
        const read = await readBiometricToken(account.username);
        if (read.status === 'cancelled') return;
        if (read.status === 'missing') {
            // A chave foi invalidada (digital nova no aparelho) ou o item sumiu: não há o que ler de novo.
            await deleteBiometricToken(account.username);
            await saveUserCredentials({ ...account, hasBiometricToken: false });
            setMessageError(DIGITAL_RECUSADA);
            setErrorTrigger(Date.now());
            return;
        }

        setIsBiometricSigningIn(true);
        try {
            const credentials = await authService.refreshToken(read.secret.refreshToken, read.secret.tenantId);
            await saveCredentials(credentials);
            // Mesma conta como atual (o _layout navega a partir dela e da sessão).
            await saveUserCredentials(account);
        } catch (error) {
            if (refreshRecusado(error)) {
                await deleteBiometricToken(account.username);
                await saveUserCredentials({ ...account, hasBiometricToken: false });
                setMessageError(DIGITAL_RECUSADA);
            } else {
                setMessageError(DIGITAL_SEM_REDE);
            }
            setErrorTrigger(Date.now());
        } finally {
            setIsBiometricSigningIn(false);
        }
    }, [saveCredentials, saveUserCredentials]);

    // Biometric authentication logic (like Agility-App)
    useEffect(() => {
        async function handleAuthenticationBiometric() {
            const current = withLegacyPassword(userCredentialsCurrent, userCredentialsList);
            // Prevenir múltiplos prompts para a MESMA conta, mas voltar a oferecer
            // quando o motorista troca de conta.
            if (!shouldPromptBiometric({
                isLoadingCredentials,
                deviceId,
                current,
                attemptedFor: biometricAttemptedFor,
            })) {
                return;
            }

            const account = current;
            if (!account) return;

            setBiometricAttemptedFor(account.username);

            if (account.hasBiometricToken) {
                await signInWithBiometricToken(account);
                return;
            }

            // Conta antiga: a digital ainda libera a senha guardada, uma última vez. O login grava o segredo e a
            // senha sai do aparelho (onSuccess → ensureBiometricToken).
            if (!account.password) return;
            if (__DEV__) console.log('[Biometric] Iniciando autenticação biométrica');

            const compatible = await LocalAuthentication.hasHardwareAsync();
            const isEnrolled = await LocalAuthentication.isEnrolledAsync();

            if (__DEV__) console.log('[Biometric] compatible:', compatible);
            if (__DEV__) console.log('[Biometric] isEnrolled:', isEnrolled);

            if (!compatible || !isEnrolled) {
                if (__DEV__) console.log('[Biometric] Dispositivo não compatível ou biometria não cadastrada');
                return;
            }

            // A digital libera a SENHA guardada da conta: o PIN/padrão do aparelho não pode fazer o mesmo
            // (quem conhece o desbloqueio da tela entraria como o motorista). Sem `disableDeviceFallback`,
            // o sistema oferecia o PIN depois de algumas falhas. "Usar senha" (iOS) devolve `user_fallback`
            // e cai no ramo de falha abaixo: o motorista segue no formulário e digita a senha.
            const result = await LocalAuthentication.authenticateAsync({
                promptMessage: 'Autentique-se para continuar',
                fallbackLabel: 'Usar senha',
                cancelLabel: 'Cancelar',
                disableDeviceFallback: true,
            });

            if (__DEV__) console.log('[Biometric] result:', result);

            if (result.success) {
                if (__DEV__) console.log('[Biometric] Autenticação bem-sucedida, chamando signIn');
                signIn({
                    emailOrUsername: account.username,
                    password: account.password,
                    tenantCode: tenantInfo?.tenantCode,
                });
            } else {
                if (__DEV__) console.log('[Biometric] Autenticação cancelada ou falhou');
            }
        }
        handleAuthenticationBiometric();
    }, [isLoadingCredentials, userCredentialsCurrent, userCredentialsList, deviceId, biometricAttemptedFor, signIn, tenantInfo, signInWithBiometricToken]);

    function handleSubmitForm({ tenantCode, email, password }: FormLoginSchema) {
        setTenantCode(tenantCode);
        setEmail(email);
        const user = !isEmailField && userCredentialsCurrent
            ? userCredentialsCurrent.username!
            : email;

        signIn({ emailOrUsername: user, password, tenantCode });
    }

    return {
        // estados
        isLoadingSignIn: isLoadingSignIn || isBiometricSigningIn,
        isLoadingCredentials,
        showMultipleAccounts,
        setShowMultipleAccounts,
        messageError,
        setMessageError,
        isEmailField,
        setIsEmailField,
        errorTrigger,
        // dados
        userCredentialsCurrent,
        userCredentialsList,
        deviceId,
        // actions
        signIn,
        saveUserCredentials,
        removeUserCredentials,
        handleSubmitForm,
    };
}
