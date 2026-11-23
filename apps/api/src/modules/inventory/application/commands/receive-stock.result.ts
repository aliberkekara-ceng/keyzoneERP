/**
 * ReceiveStockResult
 *
 * Stok girişi tamamlandığında dönen çıktı DTO'su.
 * Para/miktar hassasiyeti kaybolmaması için miktarlar string olarak döner (AGENTS.md §8).
 */
export interface ReceiveStockResult {
  readonly movementId: string;
  readonly warehouseId: string;
  readonly productId: string;
  readonly quantity: string;
  readonly unit: string;
  readonly onHandAfter: string;
  readonly availableAfter: string;
  readonly occurredAt: Date;
  readonly idempotentReplay: boolean;
}
