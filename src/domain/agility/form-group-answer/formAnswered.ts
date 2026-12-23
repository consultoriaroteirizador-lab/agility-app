import type { ServiceResponse } from '@/domain/agility/service/dto';

/**
 * O formulário dinâmico já foi enviado se o pedido tem resposta, dele mesmo, para
 * cada um dos seus formulários (`GET /services/:id` traz `formGroupAnswers`). O envio
 * é um POST de criação: mostrar o formulário de novo depois de recarregar duplicaria
 * as respostas.
 */
export function formAnsweredOnServer(
    service: Pick<ServiceResponse, 'id' | 'formGroupIds' | 'formGroupAnswers'> | null | undefined,
): boolean {
    const formGroupIds = service?.formGroupIds ?? [];
    if (!service || formGroupIds.length === 0) return false;
    const respondidos = new Set(
        (service.formGroupAnswers ?? []).filter((a) => a.entityId === service.id).map((a) => a.formGroupId),
    );
    return formGroupIds.every((id) => respondidos.has(id));
}
