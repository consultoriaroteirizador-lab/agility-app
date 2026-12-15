import { useEffect } from 'react';

import { useQueryClient } from '@tanstack/react-query';

import { registerFuelEntryOutboxHandler } from '../fuelEntryOutbox';

/**
 * Registra o envio de abastecimentos da fila. Montar ANTES de `useOutboxSync` no mesmo componente: os efeitos
 * rodam na ordem em que os hooks foram chamados, então o handler existe quando a primeira drenagem começa.
 */
export function useFuelEntryOutboxHandler(): void {
    const queryClient = useQueryClient();
    useEffect(() => {
        registerFuelEntryOutboxHandler(queryClient);
    }, [queryClient]);
}
