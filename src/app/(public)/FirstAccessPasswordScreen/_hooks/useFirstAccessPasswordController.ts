import { useEffect, useRef, useState } from 'react';

import { useMutationService } from '@/api/useMutationService';
import { authService } from '@/domain/Auth/authService';
import { FirstAccessPasswordRequest, FirstAccessPasswordResponse } from '@/domain/Auth/authType';
import {
    clearPendingFirstAccess,
    FIRST_ACCESS_TOKEN_INVALID,
    getPendingFirstAccess,
} from '@/domain/Auth/firstAccess';
import { useAuthSignIn } from '@/domain/Auth/useCases/useAuthSignIn';
import { goLoginScreen } from '@/routes/routesService';
import { useAuthCredentialsService, useTenantService } from '@/services';
import { ensureBiometricToken } from '@/services/authCredentials/biometricToken';
import { useToastService } from '@/services/Toast/useToast';

import { resolveCredentialsToSave } from '../../LoginScreen/_utils/accountBiometrics';

/**
 * Tela "Defina sua nova senha": troca a senha provisória com o `setupToken` do
 * login e entra direto com a senha nova.
 *
 * Depois do login, a conta é salva no aparelho (para a lista de contas e a
 * biometria) pelo identificador que o motorista usou, CPF ou e-mail, e mantém a
 * escolha de biometria que a conta já tinha. A senha não é guardada: com a
 * digital ligada e sem o segredo, ele é gravado com o token desta sessão, como no
 * login normal. A navegação fica com o _layout, como no login normal.
 */
export function useFirstAccessPasswordController() {
    // Lido uma vez: o pendente é limpo no fim e a tela não deve reagir a isso.
    const pendingRef = useRef(getPendingFirstAccess());
    const pending = pendingRef.current;
    const newPasswordRef = useRef('');

    const [errorMessage, setErrorMessage] = useState<string | undefined>();
    const { userCredentialsList, saveUserCredentials } = useAuthCredentialsService();
    const { saveTenant } = useTenantService();
    const { showToast } = useToastService();

    useEffect(() => {
        if (!pending) goLoginScreen();
    }, [pending]);

    const { signIn, isLoading: isLoadingSignIn } = useAuthSignIn({
        // A senha JÁ foi trocada; só o login automático falhou. A mensagem do back
        // ("Credenciais inválidas", "Sem conexão") faria o motorista achar que a troca
        // falhou e tentar a senha provisória de novo.
        onError: () => {
            clearPendingFirstAccess();
            showToast({
                message: 'Senha definida. Entre com a nova senha.',
                position: 'center',
                // A troca deu certo: aviso verde. O ToastType só tem 'success' | 'error'.
                type: 'success',
            });
            goLoginScreen();
        },
        onSuccess: async (data, userAuth) => {
            if (pending?.tenantCode) {
                await saveTenant({ tenantCode: pending.tenantCode });
            }
            if (pending) {
                const account = resolveCredentialsToSave({
                    username: pending.emailOrUsername,
                    savedList: userCredentialsList,
                    profileName: userAuth?.fullname,
                    profileAlias: userAuth?.nickname,
                });
                await saveUserCredentials(await ensureBiometricToken(account, data.result));
            }
            clearPendingFirstAccess();
        },
    });

    const mutation = useMutationService<FirstAccessPasswordResponse, FirstAccessPasswordRequest>({
        action: (request) => authService.firstAccessPassword(request),
        onError: (error) => {
            if (error.error?.code === FIRST_ACCESS_TOKEN_INVALID) {
                clearPendingFirstAccess();
                showToast({
                    message: error.error?.message ?? 'Entre de novo com a senha provisória.',
                    position: 'center',
                    type: 'error',
                });
                goLoginScreen();
                return;
            }
            // Recusa da política (PASSWORD_REJECTED_BY_POLICY) ou falha: o token continua
            // valendo e o motorista tenta outra senha nesta mesma tela.
            setErrorMessage(error.error?.message ?? 'Não foi possível definir a senha. Tente novamente.');
        },
        onSuccess: () => {
            if (!pending) return;
            signIn({
                emailOrUsername: pending.emailOrUsername,
                password: newPasswordRef.current,
                tenantCode: pending.tenantCode,
            });
        },
    });

    function submit(newPassword: string) {
        if (!pending) return;
        setErrorMessage(undefined);
        newPasswordRef.current = newPassword;
        mutation.mutate({ setupToken: pending.setupToken, newPassword });
    }

    return {
        hasPending: !!pending,
        identifier: pending?.emailOrUsername,
        errorMessage,
        isLoading: mutation.isLoading || isLoadingSignIn,
        submit,
    };
}
