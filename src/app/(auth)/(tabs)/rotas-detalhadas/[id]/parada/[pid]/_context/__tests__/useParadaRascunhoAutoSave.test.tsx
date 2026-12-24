/**
 * Achados do teste no navegador (23/12/2026): reabrir a parada regravava o rascunho restaurado sem nenhuma mudança, e
 * um PUT do rascunho saía 800 ms depois do 201 da conclusão (a tela sai antes do `resetState`, o provider fica).
 */
import React from 'react';

import TestRenderer, { act } from 'react-test-renderer';

import type { RecipientData } from '../paradaContext.types';
import { useParadaRascunhoAutoSave } from '../useParadaRascunhoAutoSave';

const mockSaveParadaDraft = jest.fn(() => Promise.resolve());
jest.mock('@/services/storage/paradaDraftStorage', () => ({
    saveParadaDraft: (...args: unknown[]) => mockSaveParadaDraft(...(args as [])),
}));

type Params = Parameters<typeof useParadaRascunhoAutoSave>[0];

const SID = 'svc-1';
const saveBackendDraft = jest.fn();
const hydratedRef = { current: SID as string | null };
const linhaDeBaseRef = { current: null as string | null };

const recebedor = (nome: string): RecipientData => ({ tipo: null, nome, tipoDocumento: 'RG', numeroDocumento: '' });

function params(over: Partial<Params> = {}): Params {
    return {
        serviceId: SID,
        hydratedRef,
        linhaDeBaseRef,
        hidratacao: 1,
        saveBackendDraft,
        isTerminalStatus: false,
        finalizing: false,
        showSuccess: false,
        recipient: recebedor('Maria'),
        observation: '',
        photos: [],
        signature: null,
        paymentAmount: '',
        paymentMethod: null,
        etapa: 4,
        checklist: { documento: false, foto: false, signature: false },
        formAnswersMap: {},
        isTransfer: false,
        transferLeg: 'pickup',
        pickupDone: false,
        pickupEvidence: null,
        ...over,
    };
}

function Harness({ p }: { p: Params }) {
    useParadaRascunhoAutoSave(p);
    return null;
}

let renderer: TestRenderer.ReactTestRenderer;
function montar(p: Params) {
    act(() => {
        renderer = TestRenderer.create(<Harness p={p} />);
    });
}
function trocar(p: Params) {
    act(() => {
        renderer.update(<Harness p={p} />);
    });
}
function passarDebounce() {
    act(() => {
        jest.advanceTimersByTime(800);
    });
}

beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    hydratedRef.current = SID;
    linhaDeBaseRef.current = null;
});
afterEach(() => {
    act(() => renderer?.unmount());
    jest.useRealTimers();
});

describe('useParadaRascunhoAutoSave', () => {
    it('não regrava o rascunho que acabou de vir do servidor; a primeira mudança real grava', () => {
        linhaDeBaseRef.current = SID;
        montar(params());
        passarDebounce();
        expect(mockSaveParadaDraft).not.toHaveBeenCalled();
        expect(saveBackendDraft).not.toHaveBeenCalled();

        trocar(params({ observation: 'portão azul' }));
        passarDebounce();
        expect(saveBackendDraft).toHaveBeenCalledTimes(1);
        expect(saveBackendDraft.mock.calls[0][0].draft.observation).toBe('portão azul');
    });

    it('a linha de base vale mesmo quando o restaurado não tem conteúdo (não engole a primeira edição)', () => {
        linhaDeBaseRef.current = SID;
        montar(params({ recipient: recebedor(''), etapa: 2 }));
        trocar(params({ recipient: recebedor('João'), etapa: 2 }));
        passarDebounce();
        expect(saveBackendDraft).toHaveBeenCalledTimes(1);
    });

    it('rascunho local mais novo que o do servidor (sem linha de base) sobe na primeira passada', () => {
        montar(params());
        passarDebounce();
        expect(saveBackendDraft).toHaveBeenCalledTimes(1);
    });

    it('conteúdo igual com objetos novos não grava de novo', () => {
        montar(params());
        passarDebounce();
        trocar(params({ recipient: recebedor('Maria'), photos: [] }));
        passarDebounce();
        expect(saveBackendDraft).toHaveBeenCalledTimes(1);
        expect(mockSaveParadaDraft).toHaveBeenCalledTimes(1);
    });

    it('re-render com o mesmo conteúdo antes do debounce ainda envia uma vez', () => {
        montar(params());
        trocar(params({ photos: [] }));
        passarDebounce();
        expect(saveBackendDraft).toHaveBeenCalledTimes(1);
    });

    it('depois da conclusão com sucesso não grava mais, nem quando o sucesso some da tela', () => {
        montar(params());
        passarDebounce();
        saveBackendDraft.mockClear();
        mockSaveParadaDraft.mockClear();

        trocar(params({ finalizing: true, etapa: 5 }));
        // Fim do `handleFinalizar`: `finalizing` cai e `showSuccess` sobe no mesmo render, status ainda não terminal.
        trocar(params({ etapa: 5, showSuccess: true }));
        passarDebounce();
        trocar(params({ etapa: 5, observation: 'depois' }));
        passarDebounce();
        expect(saveBackendDraft).not.toHaveBeenCalled();
        expect(mockSaveParadaDraft).not.toHaveBeenCalled();
    });

    it('parada reaberta depois de concluída (status terminal e de volta) grava de novo', () => {
        montar(params());
        passarDebounce();
        saveBackendDraft.mockClear();

        trocar(params({ etapa: 5, showSuccess: true }));
        trocar(params({ etapa: 5, showSuccess: true, isTerminalStatus: true }));
        // "Reabrir parada": o status volta a não terminal, e o `showSuccess` pode ter ficado ligado.
        trocar(params({ etapa: 2, showSuccess: true, observation: 'segunda tentativa' }));
        passarDebounce();
        expect(saveBackendDraft).toHaveBeenCalledTimes(1);
        expect(saveBackendDraft.mock.calls[0][0].draft.observation).toBe('segunda tentativa');
    });

    it('a trava da conclusão é por parada: outra parada grava normalmente', () => {
        montar(params({ showSuccess: true }));
        hydratedRef.current = 'svc-2';
        trocar(params({ serviceId: 'svc-2' }));
        passarDebounce();
        expect(saveBackendDraft).toHaveBeenCalledTimes(1);
        expect(saveBackendDraft.mock.calls[0][0].id).toBe('svc-2');
    });
});
