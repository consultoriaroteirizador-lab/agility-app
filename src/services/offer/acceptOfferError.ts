import { mensagemDaApi } from '@/api/apiErrorMessage';
import { KEY_ROUTINGS } from '@/domain/queryKeys';

/** Prefixo da lista de ofertas (`useFindBroadcastingRoutings`): invalidar recarrega a aba Ofertas e o aviso. */
export const KEY_OFERTAS = [KEY_ROUTINGS, 'broadcasting'] as const;

/** Texto ao motorista quando a oferta saiu do ar (retirada pelo operador, vencida ou aceita por outro). */
export const OFERTA_INDISPONIVEL = 'Esta oferta não está mais disponível.';

/**
 * O que o aceite recusado diz ao motorista. `OFFER_NOT_AVAILABLE` (services#1219) decide pelo
 * CÓDIGO, nunca pelo texto do back; `ofertaFora` manda recarregar a lista de ofertas.
 */
export function desfechoDoAceite(
  error: unknown,
  fallback: string = OFERTA_INDISPONIVEL,
): { mensagem: string; ofertaFora: boolean } {
  const code = (error as { error?: { code?: string } } | undefined)?.error?.code;
  if (code === 'OFFER_NOT_AVAILABLE') return { mensagem: OFERTA_INDISPONIVEL, ofertaFora: true };
  return { mensagem: mensagemDaApi(error, fallback), ofertaFora: false };
}
