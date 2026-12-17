/**
 * Só decide ligar ou desligar o rastreamento com as duas entradas conhecidas. Na abertura o SDK ficava pronto antes da
 * resposta do motorista: "disponível" valia false por um instante, o rastreamento era parado e religado em seguida.
 * `isLoading` do React Query é falso com a busca pausada (sem rede): offline a decisão sai com o que há no aparelho.
 */
export function trackingInputsSettled(inputs: {
    isRestoring: boolean;
    routingsLoading: boolean;
    driverLoading: boolean;
}): boolean {
    return !inputs.isRestoring && !inputs.routingsLoading && !inputs.driverLoading;
}

/** Rastreamento liga quando o motorista está em rota ativa OU disponível (ocioso). */
export function shouldTrack(hasInProgressRoute: boolean, isAvailable: boolean): boolean {
    return hasInProgressRoute || isAvailable;
}

/**
 * Valor de disponibilidade a exibir: enquanto um toggle está pendente (otimista),
 * mostra o valor pedido; caso contrário, o valor autoritativo do servidor.
 */
export function resolveDisplayedAvailability(serverValue: boolean, pending: boolean | null): boolean {
    return pending !== null ? pending : serverValue;
}
