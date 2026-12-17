import type { RoutingStatus } from '../types'

/**
 * Query parameters for listing routings
 */
export interface ListRoutingsRequest {
    /** Filter by status - optional */
    status?: RoutingStatus

    /** Várias situações de uma vez (vão como `status=A,B`); tem prioridade sobre `status`. */
    statuses?: RoutingStatus[]

    /** Filter by driver ID - optional */
    driverId?: string

    /** Filter by date - optional */
    date?: string
}



