export interface ReceiveStockReferenceInput {
  readonly type: string;
  readonly id: string;
}

/**
 * ReceiveStockCommand
 *
 * Depoya stok girişi (RECEIPT) kullanım senaryosu için girdi DTO'su.
 * - `idempotencyKey` verilirse aynı anahtarla gelen tekrar istekler çift hareket üretmez (§8.9).
 * - `occurredAt` verilmezse `ClockPort.now()` kullanılır; geçmiş tarih için `inventory.stock.backdate` izni gerekir (Q4).
 */
export interface ReceiveStockCommand {
  readonly tenantId?: string;
  readonly warehouseId: string;
  readonly productId: string;
  readonly quantity: string | number;
  readonly unit: string;
  readonly occurredAt?: Date;
  readonly reference?: ReceiveStockReferenceInput;
  readonly note?: string;
  readonly idempotencyKey?: string;
}
