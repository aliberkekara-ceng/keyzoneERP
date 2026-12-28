export interface ReserveStockReferenceInput {
  readonly type: string;
  readonly id: string;
}

export interface ReserveStockCommand {
  readonly tenantId?: string;
  readonly warehouseId: string;
  readonly productId: string;
  readonly quantity: string | number;
  readonly unit: string;
  readonly reference: ReserveStockReferenceInput;
  readonly expiresAt?: Date | null;
  readonly idempotencyKey?: string;
}

export interface ReserveStockResult {
  readonly reservationId: string;
  readonly warehouseId: string;
  readonly productId: string;
  readonly quantity: string;
  readonly unit: string;
  readonly status: 'ACTIVE' | 'RELEASED' | 'CONSUMED';
  readonly expiresAt: Date | null;
  readonly reservedAfter: string;
  readonly availableAfter: string;
  readonly idempotentReplay: boolean;
}
