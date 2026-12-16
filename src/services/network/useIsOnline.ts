import { useSyncExternalStore } from 'react';

import { onlineManager } from '@tanstack/react-query';

/** Se o aparelho está com internet agora (o mesmo `onlineManager` que pausa as queries); re-renderiza ao mudar. */
export function useIsOnline(): boolean {
  return useSyncExternalStore(
    (onChange) => onlineManager.subscribe(onChange),
    () => onlineManager.isOnline(),
  );
}
