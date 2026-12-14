import { erroTransitorio } from '@/api/apiErrorMessage';

/**
 * Diz se uma falha de refresh de token significa que o servidor RECUSOU a
 * sessão (4xx ou erro que não é de rede) e o app deve deslogar.
 * Falha de rede/timeout/5xx não é recusa: a sessão continua válida e o
 * refresh é tentado de novo quando a rede voltar.
 */
export function refreshRecusado(error: unknown): boolean {
  return !erroTransitorio(error);
}
