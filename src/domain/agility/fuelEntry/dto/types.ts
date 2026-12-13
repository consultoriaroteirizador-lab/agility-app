// Contrato da API de abastecimento do motorista (agility-services #906, spec 4A §5.1).

export type FuelType = 'DIESEL' | 'GASOLINE' | 'ETHANOL';
export type FuelPayer = 'COMPANY' | 'DRIVER';
/** Unidade do consumo do veículo (F3): km/L, ou L/h para quem mede por horímetro. */
export type EfficiencyType = 'KM_L' | 'L_H';

/** GET /fuel-entries/me/context */
export interface FuelEntryContext {
    vehicleId: string;
    plate: string;
    /** Nulo para veículo flex ou sem combustível cadastrado: o motorista escolhe. */
    defaultFuelType: FuelType | null;
    lastOdometerKm: number | null;
    /** F3 item 19: L_H troca o odômetro pelo horímetro. Ausente (back anterior à F3) = km/L. */
    efficiencyType?: EfficiencyType;
    /** Último horímetro registrado do veículo L/h (h). */
    lastHourMeter?: number | null;
    rechargeOnly: boolean;
    /** O veículo é da empresa: abastecimento pago pelo motorista vira pedido de reembolso. */
    reimbursable: boolean;
}

export type FuelReimbursementStatus = 'A_APROVAR' | 'APROVADO' | 'RECUSADO' | 'CANCELADO';

/** FuelEntryReimbursementView do back; valores em CENTAVOS. */
export interface FuelEntryReimbursement {
    status: FuelReimbursementStatus;
    requestedAmountCents: number;
    approvedAmountCents: number | null;
    reason: string | null;
    decidedAt: string | null;
}

/** Subconjunto do FuelEntryView que o app lê. */
export interface FuelEntry {
    id: string;
    vehiclePlate: string | null;
    filledAt: string;
    fuelType: FuelType;
    liters: number;
    totalValue: number;
    odometerKm: number | null;
    previousOdometerKm: number | null;
    odometerInconsistent: boolean;
    /** Horímetro (h) no veículo L/h (F3). Ausente em back anterior à F3. */
    hourMeter?: number | null;
    paidBy: FuelPayer;
    status: 'ACTIVE' | 'VOIDED';
    voidReason: string | null;
    hasOdometerPhoto: boolean;
    reimbursement: FuelEntryReimbursement | null;
}

/** A foto como o ImagePicker devolve (só o que o app usa). */
export interface ReceiptPhoto {
    uri: string;
    width: number;
    height: number;
}
