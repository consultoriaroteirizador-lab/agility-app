import { useCallback, useState } from 'react';

import { useAuthCredentialsService } from '@/services';
import { canUseBiometricToken, deleteBiometricToken, ensureBiometricToken } from '@/services/authCredentials/biometricToken';
import { useToastService } from '@/services/Toast/useToast';

/**
 * Liga e desliga o login por digital.
 *
 * Ligar grava o refresh token da sessão atual como segredo da digital (no Android o sistema pede a digital nessa
 * hora). Antes era preciso confirmar a senha, porque a digital reenviava a senha ao `/auth/login`; agora a senha não
 * é guardada e a sessão aberta já tem o que a digital vai liberar.
 *
 * Desligar apaga o segredo: a digital deixa de entrar na conta, não só de ser oferecida.
 */
export function useBiometricActivation() {
    const { userCredentialsCurrent, saveUserCredentials, authCredentials } = useAuthCredentialsService();
    const { showToast } = useToastService();

    const [isSaving, setIsSaving] = useState(false);

    const toggle = useCallback(async () => {
        if (!userCredentialsCurrent) return;

        if (!userCredentialsCurrent.allowsBiometrics && !canUseBiometricToken()) {
            showToast({ message: 'Cadastre uma digital no aparelho para entrar com biometria.', type: 'error' });
            return;
        }

        setIsSaving(true);
        try {
            if (userCredentialsCurrent.allowsBiometrics) {
                await deleteBiometricToken(userCredentialsCurrent.username);
                await saveUserCredentials({ ...userCredentialsCurrent, allowsBiometrics: false, hasBiometricToken: false });
                return;
            }
            const account = await ensureBiometricToken(
                { ...userCredentialsCurrent, allowsBiometrics: true, hasBiometricToken: false },
                authCredentials,
            );
            if (!account.hasBiometricToken) {
                showToast({ message: 'Não foi possível ativar a biometria. Tente de novo.', type: 'error' });
                return;
            }
            await saveUserCredentials(account);
            showToast({ message: 'Login com biometria ativado.', type: 'success' });
        } catch {
            showToast({ message: 'Não foi possível atualizar a configuração de biometria', type: 'error' });
        } finally {
            setIsSaving(false);
        }
    }, [userCredentialsCurrent, saveUserCredentials, authCredentials, showToast]);

    return { isSaving, toggle };
}
