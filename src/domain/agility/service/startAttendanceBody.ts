export interface StartAttendanceOptions {
    /** Localização capturada pelo app no momento do "Estou aqui" (best-effort). */
    location?: { latitude?: number; longitude?: number; accuracy?: number }
    /** Código de retirada informado pelo cliente ao motorista (quando exigido). */
    pickupCode?: string
    /** Código do motivo (catálogo) — usado quando o código é dispensado/bypass. */
    reasonCode?: string
    /** Texto livre do motivo — usado junto com reasonCode quando aplicável. */
    reasonText?: string
}

/** O corpo do start-attendance. A fila offline manda o mesmo corpo (`SERVICE_ATTENDANCE`). */
export function startAttendanceBody(opts?: StartAttendanceOptions): Record<string, unknown> {
    return {
        ...(opts?.location ?? {}),
        ...(opts?.pickupCode ? { pickupCode: opts.pickupCode } : {}),
        ...(opts?.reasonCode ? { reasonCode: opts.reasonCode } : {}),
        ...(opts?.reasonText ? { reasonText: opts.reasonText } : {}),
    }
}
