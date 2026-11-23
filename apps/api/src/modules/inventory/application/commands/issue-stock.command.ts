export interface IssueStockReferenceInput {
  readonly type: string;
  readonly id: string;
}

/**
 * IssueStockCommand
 *
 * Depodan stok çıkışı (ISSUE) kullanım senaryosu için girdi DTO'su.
 * - `idempotencyKey` verilirse aynı anahtarla gelen tekrar istekler çift çıkış üretmez (§8.9).
 * - `occurredAt` verilmezse `ClockPort.now()` kullanılır; geçmiş tarih için `inventory.stock.backdate` izni gerekir (Q4).
 */
export interface IssueStockCommand {
  readonly tenantId?: string;
  readonly warehouseId: string;
  readonly productId: string;
  readonly quantity: string | number;
  readonly unit: string;
  readonly occurredAt?: Date;
  readonly reference?: IssueStockReferenceInput;
  readonly note?: string;
  readonly idempotencyKey?: string;
}
