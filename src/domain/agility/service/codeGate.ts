import { isValidDamm } from './damm'
import type { ServiceResponse } from './dto/response/service.response'
import { ServiceType } from './dto/types'

/**
 * Checkpoint (perna) do fluxo em que o código de confirmação pode ser exigido.
 */
export type CodeLeg = 'PICKUP' | 'DELIVERY'

export interface CodeRequirement {
    /** Se o código de confirmação é obrigatório neste checkpoint, para este serviço. */
    required: boolean
    /** Se a empresa permite bypass do código (independente de `required`). */
    allowBypass: boolean
    /** Se a empresa permite conferir o código offline (só a forma, pelo dígito verificador). */
    allowOfflineCheck: boolean
}

/**
 * Confere só a FORMA do código digitado (o app nunca recebe o código nem hash dele).
 * Decide pelo tamanho primeiro: 4 dígitos é legado (sem verificador, vale sem conferência);
 * 5 dígitos confere o verificador de Damm; qualquer outra coisa é inválida.
 * Não usar `isValidDamm` sozinho: ele aceita qualquer tamanho >= 2.
 */
export function codeLooksValid(code: string): boolean {
    if (/^\d{4}$/.test(code)) return true
    if (/^\d{5}$/.test(code)) return isValidDamm(code)
    return false
}

/** Sem rede, com a conferência offline desligada pela empresa: o código só vale conferido pelo servidor. */
export const CODE_NEEDS_CONNECTION = 'Esta parada exige conexão para conferir o código.'
/** Sem rede, com a conferência offline ligada: o código digitado não passa na conferência da forma. */
export const CODE_INVALID_OFFLINE = 'Código inválido, confira com o cliente.'

/**
 * Sem rede, o servidor não confere o código: decide se o código DIGITADO pode seguir para a fila.
 * Devolve a frase que barra, ou `null` quando pode seguir. O bypass com motivo (quando a empresa permite) não
 * passa por aqui: quem chama só pergunta quando o motorista está usando o código.
 */
export function offlineCodeBlock(requirement: CodeRequirement, code: string): string | null {
    if (!requirement.required) return null
    if (!requirement.allowOfflineCheck) return CODE_NEEDS_CONNECTION
    return codeLooksValid(code.trim()) ? null : CODE_INVALID_OFFLINE
}

/**
 * Mapa tipo→checkpoint (autoritativo, definido pelo backend):
 * - PICKUP e TRANSFER têm checkpoint de retirada.
 * - DELIVERY, TRANSFER e SERVICE têm checkpoint de entrega.
 * - RETURN não tem nenhum dos dois.
 */
const PICKUP_CHECKPOINT_TYPES: ReadonlySet<ServiceType> = new Set([ServiceType.PICKUP, ServiceType.TRANSFER])
const DELIVERY_CHECKPOINT_TYPES: ReadonlySet<ServiceType> = new Set([
    ServiceType.DELIVERY,
    ServiceType.TRANSFER,
    ServiceType.SERVICE,
])

/**
 * Decide se um serviço exige código de confirmação em um dado checkpoint (retirada/entrega),
 * combinando a configuração da empresa (`confirmationCode`) com o mapa tipo→checkpoint.
 *
 * Pura e sem I/O — usada pelas telas de retirada/entrega (T3/T4) para decidir se pedem o código.
 */
export function resolveCodeRequirement(
    service: Pick<ServiceResponse, 'serviceType' | 'confirmationCode'> | null | undefined,
    leg: CodeLeg,
): CodeRequirement {
    const serviceType = service?.serviceType
    const confirmationCode = service?.confirmationCode

    if (!serviceType || !confirmationCode) {
        return { required: false, allowBypass: false, allowOfflineCheck: false }
    }

    const allowBypass = confirmationCode.allowCodeBypass ?? false
    const allowOfflineCheck = confirmationCode.allowOfflineCheck ?? false

    const required =
        leg === 'PICKUP'
            ? !!confirmationCode.requirePickupCode && PICKUP_CHECKPOINT_TYPES.has(serviceType)
            : !!confirmationCode.requireDeliveryCode && DELIVERY_CHECKPOINT_TYPES.has(serviceType)

    return { required, allowBypass, allowOfflineCheck }
}
