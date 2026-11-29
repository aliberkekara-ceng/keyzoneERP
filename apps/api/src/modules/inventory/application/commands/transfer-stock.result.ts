export interface TransferStockReferenceOutput {
  readonly type: string;
  readonly id: string;
}

/**
 * TransferStockResult
 *
 * Depolar arası transfer tamamlandığında dönen çıktı DTO'su.
 * Hem kaynak (`outMovementId`, `fromOnHandAfter`) hem hedef (`inMovementId`, `toOnHandAfter`)
 * sonuçlarını ve iki hareketi birbirine bağlayan ortak `reference` bilgisini taşır.
 */
export interface TransferStockResult {
  readonly transferReference: TransferStockReferenceOutput;
  readonly outMovementId: string;
  readonly inMovementId: string;
  readonly fromWarehouseId: string;
  readonly toWarehouseId: string;
  readonly productId: string;
  readonly quantity: string;
  readonly unit: string;
  readonly fromOnHandAfter: string;
  readonly toOnHandAfter: string;
  readonly occurredAt: Date;
  readonly idempotentReplay: boolean;
}
