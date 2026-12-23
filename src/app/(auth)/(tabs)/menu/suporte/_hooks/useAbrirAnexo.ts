import { useCallback } from 'react';
import { Linking } from 'react-native';

import { isRemoteUrl } from '@/domain/agility/chat/utils/messageUtils';
import type { useToastService } from '@/services/Toast/useToast';

/** Abre o anexo de uma bolha no app do sistema. `'use no memo'`: ver `useInfoDaConversa`. */
export function useAbrirAnexo(showToast: ReturnType<typeof useToastService>['showToast']) {
  'use no memo';
  return useCallback(
    (url: string) => {
      // Defesa extra: só abre URL remota (http/https). Hoje o card já desabilita o toque
      // quando não é, mas o Linking não deve depender só disso.
      if (!isRemoteUrl(url)) return;
      Linking.openURL(url).catch(() => {
        showToast({ message: 'Não foi possível abrir o anexo', type: 'error' });
      });
    },
    [showToast],
  );
}
