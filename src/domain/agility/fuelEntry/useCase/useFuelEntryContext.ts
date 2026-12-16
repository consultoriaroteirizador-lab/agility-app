import { useCallback } from 'react';

import { useQuery, useQueryClient } from '@tanstack/react-query';

import { erroDeRede, erroDeTimeout, erroTransitorio } from '@/api/apiErrorMessage';
import { KEY_FUEL_ENTRIES } from '@/domain/queryKeys';
import { useAuthCredentialsService } from '@/services';
import { useOutboxOwner } from '@/services/outbox';
import { loadFuelContextMirror, saveFuelContextMirror } from '@/services/storage/fuelContextStorage';

import { fuelEntryAPI } from '../fuelEntryAPI';

const CONTEXT_KEY = [KEY_FUEL_ENTRIES, 'context'];

/**
 * Placa, combustível sugerido e último odômetro. 422 (sem veículo, veículo de outra filial, elétrico) é
 * resposta definitiva: sem retry, e o menu esconde o "Abastecer". Sem rede ou 5xx, tenta de novo:
 * o QueryClient do app não tem retry nem foco, e uma falha passageira virava definitiva.
 * Sem rede e com espelho do dono (último contexto bom), devolve o espelho em vez de falhar. Por isso a query é
 * `networkMode: 'always'`: com o onlineManager offline ela ficaria pausada, o `queryFn` (e o espelho) nunca rodaria
 * e o menu esconderia o "Abastecer" justo na partida a frio sem rede.
 * Timeout não: cada tentativa espera os 60 s do `apiAgility`, e a tela Abastecer ficaria ~3 min no spinner.
 * Voltar ao Menu (`refetchIfFailed`) ou o "Tentar novamente" da tela buscam de novo.
 */
export function useFuelEntryContext() {
    const queryClient = useQueryClient();
    const { authCredentials } = useAuthCredentialsService();
    const owner = useOutboxOwner();
    const isAuthenticated = !!authCredentials?.accessToken && !!authCredentials?.tenantId;
    const query = useQuery({
        queryKey: CONTEXT_KEY,
        queryFn: async () => {
            try {
                const ctx = await fuelEntryAPI.getContext();
                if (owner) void saveFuelContextMirror(owner, ctx);
                return ctx;
            } catch (e) {
                // Sem rede o motorista ainda lança o abastecimento (vai para a fila): usa o último contexto do dono.
                const espelho = owner && erroDeRede(e) ? await loadFuelContextMirror(owner) : null;
                if (espelho) return espelho;
                throw e;
            }
        },
        enabled: isAuthenticated,
        networkMode: 'always',
        retry: (failureCount, error) => erroTransitorio(error) && !erroDeTimeout(error) && failureCount < 2,
        staleTime: 1000 * 60 * 5,
    });
    // Para o foco de tela (a aba do menu não desmonta): busca de novo só se a última busca falhou. Lê o estado
    // na hora da chamada, então a função não muda a cada render e o foco não vira busca em laço.
    const refetchIfFailed = useCallback(() => {
        if (queryClient.getQueryState(CONTEXT_KEY)?.status === 'error') {
            void queryClient.refetchQueries({ queryKey: CONTEXT_KEY, exact: true });
        }
    }, [queryClient]);
    return { context: query.data, isLoading: query.isLoading, isError: query.isError, error: query.error, refetch: query.refetch, refetchIfFailed };
}
