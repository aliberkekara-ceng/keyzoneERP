export interface AdjustStockReferenceInput {
  readonly type: string;
  readonly id: string;
}

/**
 * AdjustStockCommand
 *
 * Depoda fiziksel sayım farkı veya hasar/fire nedeniyle yapılan stok düzeltmesi
 * (`ADJUSTMENT_IN` / `ADJUSTMENT_OUT`) için girdi DTO'su.
 * - `inventory.stock.adjust` izni gerektirir.
 * - Denetlenebilirlik gereği `reason` (düzeltme gerekçesi) zorunludur (§13 Step 12).
 */
export interface AdjustStockCommand {
  readonly tenantId?: string;
  readonly warehouseId: string;
  readonly productId: string;
  readonly direction: 'IN' | 'OUT';
  readonly quantity: string | number;
  readonly unit: string;
  readonly reason: string;
  readonly occurredAt?: Date;
  readonly reference?: AdjustStockReferenceInput;
  readonly idempotencyKey?: string;
}
