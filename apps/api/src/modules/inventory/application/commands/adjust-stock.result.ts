/**
 * AdjustStockResult
 *
 * Sayım düzeltmesi tamamlandığında dönen çıktı DTO'su.
 */
export interface AdjustStockResult {
  readonly movementId: string;
  readonly warehouseId: string;
  readonly productId: string;
  readonly direction: 'IN' | 'OUT';
  readonly quantity: string;
  readonly unit: string;
  readonly reason: string;
  readonly createdBy: string;
  readonly onHandAfter: string;
  readonly availableAfter: string;
  readonly occurredAt: Date;
  readonly idempotentReplay: boolean;
}
