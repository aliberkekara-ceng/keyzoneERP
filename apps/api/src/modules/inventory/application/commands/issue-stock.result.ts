/**
 * IssueStockResult
 *
 * Stok çıkışı tamamlandığında dönen çıktı DTO'su.
 * Miktar değerleri hassasiyet kaybını önlemek için string olarak döner (AGENTS.md §8).
 */
export interface IssueStockResult {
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
