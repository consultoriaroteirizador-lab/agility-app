/**
 * Caracterização da tela genérica da parada (`parada/[pid]/index.tsx`): o que ela renderiza por
 * estado e quais ações expõe. Escrita antes de quebrar a tela em componentes e hooks, para provar
 * que a quebra não mudou nada. Parada de 1 pedido com tipo conhecido redireciona; parada agrupada
 * é o índice das notas; a vista de parada única só aparece enquanto a lista da rota carrega ou
 * para tipo desconhecido.
 */
import React from 'react';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TestRenderer, { act, ReactTestRenderer } from 'react-test-renderer';

// Sem JSX nas fábricas: o React Compiler injetaria o cache `_c`, que o jest.mock recusa.
let mockProps: Record<string, any> = {};
let mockButtons: Record<string, any> = {};
let mockTouchables: Record<string, any> = {};
jest.mock('@/components', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    const casca = (props: { children?: unknown; title?: unknown }) => createElement(View, null, props.title, props.children);
    return {
        ActivityIndicator: () => null,
        Box: casca,
        Button: (props: { title: string }) => {
            mockButtons[props.title] = props;
            return null;
        },
        LocalIcon: () => null,
        NavigationPopup: (props: unknown) => {
            mockProps.NavigationPopup = props;
            return null;
        },
        ScreenBase: casca,
        ServiceFlowTheme: casca,
        Text: casca,
        TouchableOpacityBox: (props: { accessibilityLabel?: string; children?: unknown }) => {
            mockTouchables[props.accessibilityLabel ?? 'telefone'] = props;
            return createElement(View, null, props.children);
        },
    };
});
jest.mock('@/components/Button/ButtonBack', () => ({ ButtonBack: () => null }));
jest.mock('@/components/Modal/Modal', () => ({
    __esModule: true,
    default: (props: unknown) => {
        mockProps.Modal = props;
        return null;
    },
}));
jest.mock('@/theme', () => ({ measure: new Proxy({}, { get: () => 10 }) }));

let mockParams: { id?: string; pid?: string } = {};
const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn() };
jest.mock('expo-router', () => ({
    useLocalSearchParams: () => mockParams,
    usePathname: () => '/rotas-detalhadas/rota-1/parada/s1',
    useRouter: () => mockRouter,
}));

const mockShowToast = jest.fn();
jest.mock('@/services/Toast/useToast', () => ({ useToastService: () => ({ showToast: mockShowToast }) }));
jest.mock('@/services/offline/runOrQueue', () => ({ vaiParaAFila: () => false }));
const mockQueue = jest.fn(async () => undefined);
jest.mock('@/services/offline/useQueueRouteAction', () => ({ useQueueRouteAction: () => mockQueue }));

jest.mock('@/domain/agility/address/useCase', () => ({
    useFindOneAddress: () => ({ address: null, isLoading: false }),
}));
jest.mock('@/domain/agility/driver/useCase', () => ({ useGetMe: () => ({ me: null }) }));
jest.mock('@/domain/agility/routing/useCase', () => ({ usePendingReturns: () => ({ pendentes: [] }) }));

let mockService: any = null;
let mockIsLoading = false;
let mockServices: any[] = [];
let mockIsLoadingServices = false;
let mockPedidos: any[] = [];
const mockStartAttendanceAsync = jest.fn(async (_: unknown) => ({}));
jest.mock('@/domain/agility/service/useCase', () => ({
    useFindOneService: () => ({ service: mockService, isLoading: mockIsLoading, refetch: jest.fn() }),
    useFindServicesByRoutingId: () => ({ services: mockServices, isLoading: mockIsLoadingServices }),
    useStartAttendance: () => ({ startAttendanceAsync: mockStartAttendanceAsync }),
}));
jest.mock('@/domain/agility/routing/routeCalculations', () => ({
    resolvePedidosDaParada: () => mockPedidos,
}));

const mockCompartimentoDe = jest.fn();
jest.mock('../../../_hooks', () => ({ useCompartimentoDe: () => mockCompartimentoDe }));
jest.mock('../../../_components/TransferOrderList', () => ({
    TransferOrderList: (props: unknown) => {
        mockProps.TransferOrderList = props;
        return null;
    },
}));

jest.mock('../_components/StopActions', () => ({
    StopActions: (props: unknown) => {
        mockProps.StopActions = props;
        return null;
    },
}));
jest.mock('../_components/ServiceLinesList', () => ({
    ServiceLinesList: (props: unknown) => {
        mockProps.ServiceLinesList = props;
        return null;
    },
}));
jest.mock('../_components/StopTabs', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createElement } = require('react');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { View } = require('react-native');
    return {
        StopTabs: (props: { localContent: unknown; equipmentContent: unknown }) => {
            mockProps.StopTabs = props;
            return createElement(View, null, props.localContent, props.equipmentContent);
        },
    };
});
jest.mock('../_components/shared/Map', () => ({
    Map: (props: unknown) => {
        mockProps.Map = props;
        return null;
    },
}));
jest.mock('../_components/shared/StopArrivalView', () => ({
    StopArrivalView: (props: unknown) => {
        mockProps.StopArrivalView = props;
        return null;
    },
}));
jest.mock('../_components/shared/TentativasAnteriores', () => ({
    TentativasAnteriores: (props: unknown) => {
        mockProps.TentativasAnteriores = props;
        return null;
    },
}));

let mockStopStatus: Record<string, unknown> = {};
jest.mock('../_hooks/useStopStatus', () => ({ useStopStatus: () => mockStopStatus }));
jest.mock('../_hooks/useUserLocation', () => ({ useUserLocation: () => ({ userLocation: null }) }));
// As duas instâncias de `useStopActions`, na ordem: a da tela (pid da navegação) e a do
// representante da parada agrupada. A ordem das chamadas faz parte do que se caracteriza.
const mockAcoesTela = {
    handleGoToLocation: jest.fn(),
    handleStartAttendance: jest.fn(),
    handleMarkAsFailed: jest.fn(),
    handleStartService: jest.fn(),
    isStarting: false,
    isStartingAttendance: false,
};
const mockAcoesParada = {
    handleGoToLocation: jest.fn(),
    handleStartAttendance: jest.fn(async () => true),
    handleMarkAsFailed: jest.fn(),
    handleStartService: jest.fn(),
    isStarting: true,
    isStartingAttendance: true,
};
let mockStopActionsArgs: any[] = [];
jest.mock('../_hooks/useStopActions', () => ({
    useStopActions: (args: unknown) => {
        mockStopActionsArgs.push(args);
        return mockStopActionsArgs.length % 2 === 1 ? mockAcoesTela : mockAcoesParada;
    },
}));
const mockConcluirRota = jest.fn();
let mockFecharConcluir: (() => void) | undefined;
jest.mock('../_hooks/useConcluirRotaPelaParada', () => ({
    useConcluirRotaPelaParada: (_routeId: string, onClose: () => void) => {
        mockFecharConcluir = onClose;
        return { concluirRota: mockConcluirRota, isConcluindo: false };
    },
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const StopDetailScreen = require('../index').default;

let queryClient: QueryClient;
let tree: ReactTestRenderer;

async function renderizar() {
    mockProps = {};
    mockButtons = {};
    mockTouchables = {};
    mockStopActionsArgs = [];
    await act(async () => {
        tree = TestRenderer.create(
            <QueryClientProvider client={queryClient}>
                <StopDetailScreen />
            </QueryClientProvider>,
        );
    });
}

const texto = () => JSON.stringify(tree.toJSON());

const servico = (over: Record<string, unknown> = {}) => ({
    id: 's1',
    serviceType: 'DELIVERY',
    status: 'PENDING',
    fantasyName: 'Mercado Bom Preço',
    identificationCode: 'PED-1',
    address: { street: 'Rua A', number: '10', city: 'Campinas', latitude: -22.9, longitude: -47.06 },
    estimatedArrival: '2026-12-23T11:00:00.000Z',
    estimatedCompletion: '2026-12-23T12:00:00.000Z',
    attemptCount: 1,
    ...over,
});

const STATUS_PADRAO = {
    isNextStop: true,
    isInProgress: false,
    isInAttendance: false,
    isCompleted: false,
    isCanceled: false,
    hasOtherServiceInProgress: false,
    canStartService: true,
    startBlockReason: null,
    canCompleteRouting: false,
};

beforeEach(() => {
    queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    mockParams = { id: 'rota-1', pid: 's1' };
    mockService = servico();
    mockIsLoading = false;
    mockServices = [mockService];
    mockIsLoadingServices = false;
    mockPedidos = [mockService];
    mockStopStatus = { ...STATUS_PADRAO };
});
afterEach(() => {
    queryClient.clear();
    jest.clearAllMocks();
    jest.restoreAllMocks();
});

describe('estados de borda', () => {
    it('sem parâmetros da rota: mensagem de erro e botão Voltar', async () => {
        mockParams = { id: '', pid: '' };
        await renderizar();
        expect(texto()).toContain('Erro: Parâmetros da rota não encontrados');
        mockButtons.Voltar.onPress();
        expect(mockRouter.back).toHaveBeenCalled();
    });

    it('carregando: indicador e texto', async () => {
        mockIsLoading = true;
        await renderizar();
        expect(texto()).toContain('Carregando parada...');
        expect(mockRouter.replace).not.toHaveBeenCalled();
    });

    it('sem a parada: "Parada não encontrada" e Voltar', async () => {
        mockService = null;
        await renderizar();
        expect(texto()).toContain('Parada não encontrada');
        mockButtons.Voltar.onPress();
        expect(mockRouter.back).toHaveBeenCalled();
    });
});

describe('redirecionamento da parada de 1 pedido', () => {
    it.each([
        ['DELIVERY', '/rotas-detalhadas/[id]/parada/[pid]/entrega'],
        ['PICKUP', '/rotas-detalhadas/[id]/parada/[pid]/coleta'],
        ['SERVICE', '/rotas-detalhadas/[id]/parada/[pid]/service'],
        ['TRANSFER', '/rotas-detalhadas/[id]/parada/[pid]/transfer'],
        ['RETURN', '/rotas-detalhadas/[id]/parada/[pid]/retorno'],
    ])('%s vai para %s', async (tipo, pathname) => {
        mockService = servico({ serviceType: tipo });
        mockPedidos = [mockService];
        await renderizar();
        expect(mockRouter.replace).toHaveBeenCalledTimes(1);
        expect(mockRouter.replace).toHaveBeenCalledWith({ pathname, params: { id: 'rota-1', pid: 's1' } });
    });

    it('não redireciona enquanto a lista da rota carrega', async () => {
        mockIsLoadingServices = true;
        await renderizar();
        expect(mockRouter.replace).not.toHaveBeenCalled();
    });

    it('não redireciona parada agrupada', async () => {
        mockPedidos = [servico(), servico({ id: 's2' })];
        await renderizar();
        expect(mockRouter.replace).not.toHaveBeenCalled();
    });
});

describe('vista de parada única (lista da rota ainda carregando)', () => {
    beforeEach(() => {
        mockIsLoadingServices = true;
    });

    it('cabeçalho, tag de tipo e horário, mapa, abas e dados do cliente', async () => {
        mockService = servico({ problemDescription: 'Portão azul', clientPhone: '1999999' });
        await renderizar();
        const t = texto();
        expect(t).toContain('Rua A');
        expect(t).toContain('Mercado Bom Preço');
        expect(t).toContain('PED-1');
        expect(t).toContain('Serviço: ');
        expect(t).toContain('Entrega');
        expect(t).toContain('Observação');
        expect(t).toContain('Portão azul');
        expect(t).not.toContain('Origem (coleta)');
        expect(mockProps.Map).toMatchObject({ latitude: -22.9, longitude: -47.06, customerName: 'Mercado Bom Preço', userLocation: null, isLoadingAddress: false });
        expect(mockProps.StopTabs).toMatchObject({ activeTab: 'local', linesTabLabel: 'Itens' });
        expect(mockProps.ServiceLinesList).toMatchObject({ serviceType: 'DELIVERY', compartimentoDe: mockCompartimentoDe });
        expect(mockProps.TentativasAnteriores).toEqual({ serviceId: 's1', attemptCount: 1 });
        expect(mockTouchables.telefone).toBeDefined();
        expect(mockProps.NavigationPopup).toMatchObject({ visible: false });
        expect(mockProps.NavigationPopup.destination).toMatchObject({ latitude: -22.9, longitude: -47.06, name: 'Mercado Bom Preço', type: 'Entrega' });
        expect(mockProps.Modal).toMatchObject({ isVisible: false, title: 'Concluir rota', buttonActionTitle: 'Concluir', buttonCloseTitle: 'Cancelar' });
    });

    it('sem telefone, sem observação e com tipo desconhecido: rótulo é o próprio tipo', async () => {
        mockService = servico({ serviceType: 'OUTRO' });
        mockIsLoadingServices = false;
        await renderizar();
        expect(mockRouter.replace).not.toHaveBeenCalled();
        expect(mockTouchables.telefone).toBeUndefined();
        expect(texto()).not.toContain('Observação');
        expect(mockProps.NavigationPopup.destination).toMatchObject({ type: 'OUTRO' });
    });

    it('TRANSFER mostra origem e destino', async () => {
        mockService = servico({ serviceType: 'TRANSFER', pickupAddress: { street: 'Rua Origem' }, deliveryAddress: { street: 'Rua Destino' } });
        await renderizar();
        const t = texto();
        expect(t).toContain('Origem (coleta)');
        expect(t).toContain('Rua Origem');
        expect(t).toContain('Destino (entrega)');
        expect(t).toContain('Rua Destino');
    });

    it('StopActions recebe o status da parada e as ações da tela', async () => {
        await renderizar();
        const p = mockProps.StopActions;
        expect(p).toMatchObject({ ...STATUS_PADRAO, hasArrivedAtLocation: false, isStarting: false, isStartingAttendance: false, isCompletingRouting: false });
        expect(p.onGoToLocation).toBe(mockAcoesTela.handleGoToLocation);

        p.onArrivedAtLocation();
        expect(mockAcoesTela.handleStartAttendance).toHaveBeenCalledTimes(1);

        p.onServiceCompleted();
        expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/rotas-detalhadas/[id]/parada/[pid]/service', params: { id: 'rota-1', pid: 's1' } });
        p.onServiceNotCompleted();
        expect(mockRouter.push).toHaveBeenLastCalledWith({ pathname: '/rotas-detalhadas/[id]/parada/[pid]/nao-realizado', params: { id: 'rota-1', pid: 's1' } });
    });

    it('"Estou aqui" não reinicia atendimento já aberto nem parada terminal', async () => {
        mockService = servico({ status: 'IN_ATTENDANCE' });
        await renderizar();
        expect(mockProps.StopActions.hasArrivedAtLocation).toBe(true);
        mockProps.StopActions.onArrivedAtLocation();
        mockService = servico({ status: 'COMPLETED' });
        await renderizar();
        mockProps.StopActions.onArrivedAtLocation();
        expect(mockAcoesTela.handleStartAttendance).not.toHaveBeenCalled();
    });

    it('concluir rota abre o modal, confirma e fecha', async () => {
        await renderizar();
        await act(async () => mockProps.StopActions.onCompleteRouting());
        expect(mockProps.Modal.isVisible).toBe(true);
        mockProps.Modal.onPress();
        expect(mockConcluirRota).toHaveBeenCalledTimes(1);
        await act(async () => mockFecharConcluir?.());
        expect(mockProps.Modal.isVisible).toBe(false);
        await act(async () => mockProps.StopActions.onCompleteRouting());
        await act(async () => mockProps.Modal.onClose());
        expect(mockProps.Modal.isVisible).toBe(false);
    });

    it('mapa abre o popup de navegação; suporte volta para a parada; troca de aba', async () => {
        await renderizar();
        await act(async () => mockProps.Map.onNavigatePress());
        expect(mockProps.NavigationPopup.visible).toBe(true);
        await act(async () => mockProps.NavigationPopup.onClose());
        expect(mockProps.NavigationPopup.visible).toBe(false);

        mockTouchables['Falar com o suporte'].onPress();
        expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/(auth)/(tabs)/menu/suporte', params: { returnTo: '/rotas-detalhadas/rota-1/parada/s1' } });

        await act(async () => mockProps.StopTabs.onTabChange('equipment'));
        expect(mockProps.StopTabs.activeTab).toBe('equipment');
    });

    it('chama useStopActions duas vezes: a tela e o representante da parada', async () => {
        await renderizar();
        expect(mockStopActionsArgs.slice(0, 2)).toEqual([
            { serviceId: 's1', routeId: 'rota-1', serviceStatus: 'PENDING', isServiceInProgress: undefined, serviceStartDate: null },
            { serviceId: 's1', routeId: 'rota-1', serviceStatus: 'PENDING', isServiceInProgress: undefined, serviceStartDate: null },
        ]);
    });
});

describe('parada agrupada', () => {
    it('ainda não atendida e só com entregas: bloco de chegada da porta', async () => {
        mockPedidos = [servico({ id: 'n1', status: 'IN_PROGRESS' }), servico({ id: 'n2' })];
        mockServices = mockPedidos;
        await renderizar();
        expect(mockProps.TransferOrderList).toBeUndefined();
        const p = mockProps.StopArrivalView;
        expect(p).toMatchObject({
            effectiveAddress: mockService.address,
            routeId: 'rota-1',
            isEnRoute: true,
            isStarting: true,
            isStartingAttendance: true,
            isStartBlocked: false,
            startBlockReason: null,
            notasBadge: '2 notas',
        });
        expect(p.service.id).toBe('n1');
        expect(mockStopActionsArgs[1]).toMatchObject({ serviceId: 'n1', serviceStatus: 'IN_PROGRESS' });

        p.onGoToLocation();
        expect(mockAcoesParada.handleStartService).toHaveBeenCalledTimes(1);
        p.onArrived();
        expect(mockAcoesParada.handleStartAttendance).toHaveBeenCalledTimes(1);
    });

    it('bloqueada pela regra de ordem: toast em vez de agir', async () => {
        mockPedidos = [servico({ id: 'n1' }), servico({ id: 'n2' })];
        mockStopStatus = { ...STATUS_PADRAO, startBlockReason: 'Conclua a parada anterior' };
        await renderizar();
        mockProps.StopArrivalView.onGoToLocation();
        mockProps.StopArrivalView.onArrived();
        expect(mockShowToast).toHaveBeenCalledTimes(2);
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Conclua a parada anterior', type: 'error' });
        expect(mockAcoesParada.handleStartService).not.toHaveBeenCalled();
        expect(mockAcoesParada.handleStartAttendance).not.toHaveBeenCalled();
    });

    it('já atendida: lista de notas; abrir nota pendente inicia o atendimento dela e navega', async () => {
        mockPedidos = [servico({ id: 'n1', status: 'IN_ATTENDANCE', notaFiscal: '123' }), servico({ id: 'n2' })];
        mockServices = mockPedidos;
        const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
        await renderizar();
        expect(mockProps.StopArrivalView).toBeUndefined();
        expect(texto()).toContain('"2"," notas nesta parada — confirme uma de cada vez."');
        const lista = mockProps.TransferOrderList;
        expect(lista).toMatchObject({ titulo: 'Notas desta parada (2)', openLabel: 'Abrir', compartimentoDe: mockCompartimentoDe });
        expect(lista.paradas).toHaveLength(2);
        expect(lista.notaFiscalDeCard(lista.paradas[0], 0)).toBe('NF 123');
        expect(lista.subtituloDeCard(lista.paradas[1], 1)).toMatch(/^Nota 2 de 2/);

        await act(async () => lista.onOpen('n2'));
        expect(mockStartAttendanceAsync).toHaveBeenCalledWith({ id: 'n2' });
        expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/rotas-detalhadas/[id]/parada/[pid]/entrega', params: { id: 'rota-1', pid: 'n2' } });
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['services', 'n2'] });
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['services', 'routing', 'rota-1'] });
    });

    it('abrir nota já em atendimento só navega', async () => {
        mockPedidos = [servico({ id: 'n1', status: 'IN_ATTENDANCE' }), servico({ id: 'n2' })];
        await renderizar();
        await act(async () => mockProps.TransferOrderList.onOpen('n1'));
        expect(mockStartAttendanceAsync).not.toHaveBeenCalled();
        expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/rotas-detalhadas/[id]/parada/[pid]/entrega', params: { id: 'rota-1', pid: 'n1' } });
    });

    it('grupo com coleta: sem bloco de chegada e abrir nota não inicia atendimento', async () => {
        mockPedidos = [servico({ id: 'n1', serviceType: 'PICKUP' }), servico({ id: 'n2' })];
        await renderizar();
        expect(mockProps.StopArrivalView).toBeUndefined();
        await act(async () => mockProps.TransferOrderList.onOpen('n1'));
        expect(mockStartAttendanceAsync).not.toHaveBeenCalled();
        expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/rotas-detalhadas/[id]/parada/[pid]/coleta', params: { id: 'rota-1', pid: 'n1' } });
    });

    it('falha ao iniciar atendimento da nota: toast com a mensagem; "já em atendimento" conta como sucesso', async () => {
        mockPedidos = [servico({ id: 'n1', status: 'IN_ATTENDANCE' }), servico({ id: 'n2' })];
        const invalidate = jest.spyOn(queryClient, 'invalidateQueries');
        await renderizar();
        mockStartAttendanceAsync.mockRejectedValueOnce({ error: { message: 'Pedido cancelado' } });
        await act(async () => mockProps.TransferOrderList.onOpen('n2'));
        expect(mockShowToast).toHaveBeenCalledWith({ message: 'Pedido cancelado', type: 'error' });

        mockStartAttendanceAsync.mockRejectedValueOnce({ message: 'Serviço já está em atendimento' });
        await act(async () => mockProps.TransferOrderList.onOpen('n2'));
        expect(mockShowToast).toHaveBeenCalledTimes(1);
        expect(invalidate).toHaveBeenCalledWith({ queryKey: ['services', 'n2'] });
    });
});
