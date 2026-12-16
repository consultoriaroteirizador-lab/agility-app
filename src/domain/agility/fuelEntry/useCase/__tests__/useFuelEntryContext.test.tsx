import React from 'react';

import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import TestRenderer, { act } from 'react-test-renderer';

import { useFuelEntryContext } from '../useFuelEntryContext';

const mockOwner = jest.fn<string | null, []>(() => 't:u');
jest.mock('@/services/outbox', () => ({ useOutboxOwner: () => mockOwner() }));
const mockSave = jest.fn();
const mockLoad = jest.fn();
jest.mock('@/services/storage/fuelContextStorage', () => ({
    saveFuelContextMirror: (...a: unknown[]) => mockSave(...a),
    loadFuelContextMirror: (...a: unknown[]) => mockLoad(...a),
}));
jest.mock('../../fuelEntryAPI', () => ({ fuelEntryAPI: { getContext: jest.fn() } }));
jest.mock('@/services', () => ({
    useAuthCredentialsService: () => ({ authCredentials: { accessToken: 'token', tenantId: 'tenant' } }),
}));
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { fuelEntryAPI } = require('../../fuelEntryAPI');

const CONTEXTO = { vehicleId: 'v1', plate: 'ABC1D23', defaultFuelType: 'DIESEL', lastOdometerKm: 48000, rechargeOnly: false };
const SEM_REDE = { success: false, error: { message: 'Sem conexão com o servidor.', code: 'AU-000' } };
const FORA_DO_AR = { success: false, error: { message: 'Erro interno', code: 'N/A' }, response: { status: 503 } };
const SEM_VEICULO = { success: false, error: { message: 'Você não tem veículo associado. Fale com a central.', code: 'N/A' }, response: { status: 422 } };
const TIMEOUT = { success: false, error: { message: 'A requisição demorou demais.', code: 'AU-000', timeout: true } };

let queryClient: QueryClient;
let tree: TestRenderer.ReactTestRenderer;
let hook!: ReturnType<typeof useFuelEntryContext>;

beforeEach(() => {
    fuelEntryAPI.getContext.mockReset();
    mockSave.mockReset().mockResolvedValue(undefined);
    mockLoad.mockReset().mockResolvedValue(null);
    mockOwner.mockReturnValue('t:u');
    // retryDelay 0: o hook decide SE tenta de novo; o teste não espera o intervalo.
    queryClient = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
});

afterEach(() => {
    act(() => tree.unmount());
    queryClient.clear();
});

function render() {
    function Probe() {
        hook = useFuelEntryContext();
        return null;
    }
    act(() => {
        tree = TestRenderer.create(
            <QueryClientProvider client={queryClient}>
                <Probe />
            </QueryClientProvider>,
        );
    });
}

async function ate(cond: () => boolean) {
    for (let i = 0; i < 100 && !cond(); i++) {
        await act(async () => {
            await new Promise((r) => setTimeout(r, 10));
        });
    }
}

it.each([
    ['sem rede', SEM_REDE],
    ['servidor fora do ar (5xx)', FORA_DO_AR],
])('%s: tenta de novo antes de desistir', async (_n, erro) => {
    fuelEntryAPI.getContext.mockRejectedValue(erro);
    render();
    await ate(() => hook.isError);
    expect(hook.isError).toBe(true);
    expect(fuelEntryAPI.getContext).toHaveBeenCalledTimes(3);
});

it('422 (sem veículo, outra filial, elétrico) é resposta definitiva: uma busca só', async () => {
    fuelEntryAPI.getContext.mockRejectedValue(SEM_VEICULO);
    render();
    await ate(() => hook.isError);
    expect(hook.isError).toBe(true);
    expect(fuelEntryAPI.getContext).toHaveBeenCalledTimes(1);
});

it('timeout não tenta de novo: cada tentativa espera os 60 s do apiAgility, e a tela Abastecer ficava ~3 min no spinner', async () => {
    fuelEntryAPI.getContext.mockRejectedValue(TIMEOUT);
    render();
    await ate(() => hook.isError);
    expect(hook.isError).toBe(true);
    expect(fuelEntryAPI.getContext).toHaveBeenCalledTimes(1);
});

it('refetchIfFailed: depois de uma falha, busca de novo e carrega o contexto', async () => {
    fuelEntryAPI.getContext.mockRejectedValueOnce(SEM_VEICULO).mockResolvedValue(CONTEXTO);
    render();
    await ate(() => hook.isError);
    act(() => hook.refetchIfFailed());
    await ate(() => hook.context !== undefined);
    expect(hook.context).toEqual(CONTEXTO);
    expect(fuelEntryAPI.getContext).toHaveBeenCalledTimes(2);
});

it('refetchIfFailed: com o contexto carregado, não busca de novo', async () => {
    fuelEntryAPI.getContext.mockResolvedValue(CONTEXTO);
    render();
    await ate(() => hook.context !== undefined);
    act(() => hook.refetchIfFailed());
    // Poucos ciclos bastam: uma busca disparada aqui sairia no primeiro. `ate(() => false)` (100 ciclos)
    // estourava os 5 s do jest com a suíte em paralelo.
    for (let i = 0; i < 5; i++) {
        await act(async () => {
            await new Promise((r) => setTimeout(r, 10));
        });
    }
    expect(fuelEntryAPI.getContext).toHaveBeenCalledTimes(1);
});

it('sucesso: espelha o contexto para o dono', async () => {
    fuelEntryAPI.getContext.mockResolvedValue(CONTEXTO);
    render();
    await ate(() => hook.context !== undefined);
    expect(mockSave).toHaveBeenCalledWith('t:u', CONTEXTO);
});

it('sem rede e com espelho do dono: devolve o espelho, sem erro', async () => {
    fuelEntryAPI.getContext.mockRejectedValue(SEM_REDE);
    mockLoad.mockResolvedValue(CONTEXTO);
    render();
    await ate(() => hook.context !== undefined);
    expect(mockLoad).toHaveBeenCalledWith('t:u');
    expect(hook.context).toEqual(CONTEXTO);
    expect(hook.isError).toBe(false);
});

it('sem rede e sem espelho: continua o erro de rede', async () => {
    fuelEntryAPI.getContext.mockRejectedValue(SEM_REDE);
    render();
    await ate(() => hook.isError);
    expect(hook.isError).toBe(true);
    expect(hook.context).toBeUndefined();
});

it('422 não cai no espelho: é resposta definitiva do back', async () => {
    fuelEntryAPI.getContext.mockRejectedValue(SEM_VEICULO);
    mockLoad.mockResolvedValue(CONTEXTO);
    render();
    await ate(() => hook.isError);
    expect(hook.isError).toBe(true);
    expect(mockLoad).not.toHaveBeenCalled();
});

describe('com o onlineManager offline (partida a frio sem rede)', () => {
    afterEach(() => onlineManager.setOnline(true));

    it('sem cache e com espelho: o contexto vem do espelho, a query não fica pausada', async () => {
        onlineManager.setOnline(false);
        fuelEntryAPI.getContext.mockRejectedValue(SEM_REDE);
        mockLoad.mockResolvedValue(CONTEXTO);
        render();
        await ate(() => hook.context !== undefined);
        expect(hook.context).toEqual(CONTEXTO);
        expect(hook.isError).toBe(false);
    });
});
