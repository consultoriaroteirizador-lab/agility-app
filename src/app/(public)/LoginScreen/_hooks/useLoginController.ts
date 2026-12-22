// src/screens/Login/hooks/useLoginController.ts
import { useCallback, useEffect, useRef, useState } from 'react';

import * as LocalAuthentication from 'expo-local-authentication';

import { AuthRequest } from '@/domain/Auth/authType';
import { firstAccessFromLoginError, loginErrorMessage, setPendingFirstAccess } from '@/domain/Auth/firstAccess';
import { useAuthSignIn } from '@/domain/Auth/useCases/useAuthSignIn';
import { FormLoginSchema } from '@/formValidate/formLoginSchema';
import { goFirstAccessPasswordScreen } from '@/routes/routesService';
import { useAuthCredentialsService, useNotification, useTenantService } from '@/services';

import { resolveCredentialsToSave, shouldPromptBiometric } from '../_utils/accountBiometrics';

export function useLoginController() {
    const {
        userCredentialsCurrent,
        userCredentialsList,
        isLoading: isLoadingCredentials,
        saveUserCredentials,
        removeUserCredentials,
    } = useAuthCredentialsService();

    const { deviceId } = useNotification();
    const { tenantInfo, saveTenant } = useTenantService();

    const [messageError, setMessageError] = useState<string | undefined>();
    const [showMultipleAccounts, setShowMultipleAccounts] = useState(false);
    const [isEmailField, setIsEmailField] = useState(false);
    const [password, setPassword] = useState<string>('');
    const [tenantCode, setTenantCode] = useState<string>('');
    const [email, setEmail] = useState<string>('');

    const [errorTrigger, setErrorTrigger] = useState(0);
    // Guarda o USUARIO para quem a digital ja foi oferecida — nao um booleano.
    // Com booleano, apos trocar de conta a nova nunca recebia a oferta.
    const [biometricAttemptedFor, setBiometricAttemptedFor] = useState<string | null>(null);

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

            // Usar email do state ou das credenciais salvas
            const userEmail = email || userCredentialsCurrent?.username;
            // Usar password do state ou das credenciais salvas (para login biométrico)
            const userPassword = password || userCredentialsCurrent?.password;

            if (__DEV__) console.log('[LoginController] userEmail:', userEmail);
            if (__DEV__) console.log('[LoginController] userPassword:', userPassword ? 'definida' : 'vazia');

            if (userEmail && userPassword) {
                // A preferencia de biometria (e o nome) vem da PROPRIA conta que
                // esta entrando — nunca de userCredentialsCurrent, que ao trocar
                // ou adicionar conta ainda aponta para a conta anterior.
                // Conta desconhecida fica com allowsBiometrics undefined e o
                // _layout leva para RegisterAllowsBiometricScreen.
                const credentialsToSave = resolveCredentialsToSave({
                    username: userEmail,
                    password: userPassword,
                    savedList: userCredentialsList,
                    profileName: userAuthFromProfile?.fullname,
                    profileAlias: userAuthFromProfile?.nickname,
                });

                if (__DEV__) console.log('[LoginController] allowsBiometrics:', credentialsToSave.allowsBiometrics);
                if (__DEV__) console.log('[LoginController] userName:', credentialsToSave.name);

                await saveUserCredentials(credentialsToSave);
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

    // Biometric authentication logic (like Agility-App)
    useEffect(() => {
        async function handleAuthenticationBiometric() {
            // Prevenir múltiplos prompts para a MESMA conta, mas voltar a oferecer
            // quando o motorista troca de conta.
            if (!shouldPromptBiometric({
                isLoadingCredentials,
                deviceId,
                current: userCredentialsCurrent,
                attemptedFor: biometricAttemptedFor,
            })) {
                return;
            }

            const account = userCredentialsCurrent;
            // Redundante em runtime (o gate acima ja garante), so estreita o tipo.
            if (!account?.password) return;

            setBiometricAttemptedFor(account.username);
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
                setPassword(account.password);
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
    }, [isLoadingCredentials, userCredentialsCurrent, deviceId, biometricAttemptedFor, signIn, tenantInfo]);

    function handleSubmitForm({ tenantCode, email, password }: FormLoginSchema) {
        setTenantCode(tenantCode);
        setPassword(password);
        setEmail(email);
        const user = !isEmailField && userCredentialsCurrent
            ? userCredentialsCurrent.username!
            : email;

        signIn({ emailOrUsername: user, password, tenantCode });
    }

    return {
        // estados
        isLoadingSignIn,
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
