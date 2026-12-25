import { mensagemDaApi } from '@/api/apiErrorMessage';
import { KEY_ROUTINGS } from '@/domain/queryKeys';

/** Prefixo da lista de ofertas (`useFindBroadcastingRoutings`): invalidar recarrega a aba Ofertas e o aviso. */
export const KEY_OFERTAS = [KEY_ROUTINGS, 'broadcasting'] as const;

/** Texto ao motorista quando a oferta saiu do ar (retirada pelo operador, vencida ou aceita por outro). */
export const OFERTA_INDISPONIVEL = 'Esta oferta não está mais disponível.';

/** Texto ao motorista que não está transmitindo a posição: o aceite exige transmissão recente. */
export const SEM_TRANSMITIR = 'Ative a localização do aparelho para aceitar. Se já estiver ativa, tente de novo em alguns segundos.';

function codigoDoErro(error: unknown): string | undefined {
  return (error as { error?: { code?: string } } | undefined)?.error?.code;
}

/** O servidor recusou o aceite porque não recebeu posição recente deste motorista. A oferta continua válida. */
export function recusadoPorNaoTransmitir(error: unknown): boolean {
  return codigoDoErro(error) === 'DRIVER_NOT_TRANSMITTING';
}

/**
 * O que o aceite recusado diz ao motorista. `OFFER_NOT_AVAILABLE` (services#1219) decide pelo
 * CÓDIGO, nunca pelo texto do back; `ofertaFora` manda recarregar a lista de ofertas.
 */
export function desfechoDoAceite(
  error: unknown,
  fallback: string = OFERTA_INDISPONIVEL,
): { mensagem: string; ofertaFora: boolean } {
  if (codigoDoErro(error) === 'OFFER_NOT_AVAILABLE') return { mensagem: OFERTA_INDISPONIVEL, ofertaFora: true };
  if (recusadoPorNaoTransmitir(error)) return { mensagem: SEM_TRANSMITIR, ofertaFora: false };
  return { mensagem: mensagemDaApi(error, fallback), ofertaFora: false };
}
