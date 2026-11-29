export interface TransferStockReferenceInput {
  readonly type: string;
  readonly id: string;
}

/**
 * TransferStockCommand
 *
 * İki depo arasında atomik stok transferi (TRANSFER_OUT + TRANSFER_IN) için girdi DTO'su.
 * - Kaynak ve hedef hareketler aynı `reference` ile birbirine bağlanır (§8.4, §13 Step 11).
 * - `idempotencyKey` verilirse tekrar istekler çift transfer üretmez.
 */
export interface TransferStockCommand {
  readonly tenantId?: string;
  readonly fromWarehouseId: string;
  readonly toWarehouseId: string;
  readonly productId: string;
  readonly quantity: string | number;
  readonly unit: string;
  readonly occurredAt?: Date;
  readonly reference?: TransferStockReferenceInput;
  readonly note?: string;
  readonly idempotencyKey?: string;
}
