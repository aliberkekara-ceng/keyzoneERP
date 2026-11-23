import { Decimal } from 'decimal.js';
import { StockBalance } from '../../domain/entities/stock-balance.entity.js';
import { StockMovement } from '../../domain/entities/stock-movement.entity.js';
import { StockRepositoryPort } from '../ports/stock.repository.port.js';

/**
 * InMemoryStockRepository
 *
 * YALNIZCA birim testlerinde kullanılan bellek-içi (RAM) sahte stok repository'si.
 * Veritabanı olmadan `ReceiveStock`, `IssueStock`, `TransferStock` vb. handler'ları
 * saliseler içinde test etmeyi sağlar.
 */
export class InMemoryStockRepository implements StockRepositoryPort {
  private readonly balances = new Map<string, StockBalance>();
  private readonly movements = new Map<string, StockMovement>();

  private balanceKey(
    tenantId: string,
    warehouseId: string,
    productId: string,
  ): string {
    return `${tenantId}::${warehouseId}::${productId}`;
  }

  private movementKey(tenantId: string, movementId: string): string {
    return `${tenantId}::${movementId}`;
  }

  public async findBalance(
    tenantId: string,
    warehouseId: string,
    productId: string,
  ): Promise<StockBalance | null> {
    return (
      this.balances.get(this.balanceKey(tenantId, warehouseId, productId)) ??
      null
    );
  }

  public async saveBalance(balance: StockBalance): Promise<void> {
    const key = this.balanceKey(
      balance.tenantId,
      balance.warehouseId,
      balance.productId,
    );
    this.balances.set(key, balance);
  }

  public async findMovementById(
    tenantId: string,
    movementId: string,
  ): Promise<StockMovement | null> {
    return this.movements.get(this.movementKey(tenantId, movementId)) ?? null;
  }

  public async appendMovement(movement: StockMovement): Promise<void> {
    const key = this.movementKey(movement.tenantId, movement.id);
    this.movements.set(key, movement);
  }

  // Test yardımcı metotları
  public getAllMovements(): StockMovement[] {
    return Array.from(this.movements.values());
  }

  public getAllBalances(): StockBalance[] {
    return Array.from(this.balances.values());
  }

  /**
   * "Bakiye = Hareketlerin işaretli toplamı" invariant'ını doğrulamak için yardımcı metot.
   */
  public calculateSignedMovementSum(
    tenantId: string,
    warehouseId: string,
    productId: string,
  ): Decimal {
    let sum = new Decimal(0);
    for (const movement of this.movements.values()) {
      if (
        movement.tenantId === tenantId &&
        movement.warehouseId === warehouseId &&
        movement.productId === productId
      ) {
        sum =
          movement.direction === 'IN'
            ? sum.plus(movement.quantity.amount)
            : sum.minus(movement.quantity.amount);
      }
    }
    return sum;
  }
}
