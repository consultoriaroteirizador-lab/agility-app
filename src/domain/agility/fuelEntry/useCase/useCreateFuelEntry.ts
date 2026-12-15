import { useMutation, useQueryClient } from '@tanstack/react-query';

import { KEY_FUEL_ENTRIES } from '@/domain/queryKeys';

import { fuelEntryAPI, type FuelEntrySendInput } from '../fuelEntryAPI';

/**
 * `mutateAsync`: REJEITA no erro, e a tela mostra a frase no toast (sem o modal do useMutationService).
 * `onSettled`: o contexto (último odômetro) e "Meus abastecimentos" moram sob a mesma chave.
 */
export function useCreateFuelEntry() {
    const queryClient = useQueryClient();
    const { mutateAsync, isPending } = useMutation({
        mutationFn: (v: FuelEntrySendInput) => fuelEntryAPI.send(v),
        onSettled: () => {
            void queryClient.invalidateQueries({ queryKey: [KEY_FUEL_ENTRIES] });
        },
    });
    return { createFuelEntry: mutateAsync, isPending };
}
