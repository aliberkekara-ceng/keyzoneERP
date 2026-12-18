import { Decimal } from 'decimal.js';
import { StockBalance } from '../../domain/entities/stock-balance.entity.js';
import { StockMovement } from '../../domain/entities/stock-movement.entity.js';
import {
  MovementAlreadyReversedError,
  OptimisticLockError,
} from '../../domain/errors/index.js';
import { StockRepositoryPort } from '../ports/stock.repository.port.js';

/**
 * InMemoryStockRepository
 *
 * YALNIZCA birim testlerinde kullanılan bellek-içi (RAM) sahte stok repository'si.
 * - `findBalance` her okumada bağımsız bir snapshot (`reconstitute`) döner; böylece
 *   `saveBalance` çağrılmadan önce yapılan değişiklikler veya hata alan denemeler
 *   depodaki kalıcı nesneyi bozmaz.
 * - `saveBalance`, gerçek PostgreSQL repository'si gibi `version` kontrolü yapar ve
 *   her güncellemede `version` değerini 1 artırır.
 */
export class InMemoryStockRepository implements StockRepositoryPort {
  private readonly balances = new Map<string, StockBalance>();
  private readonly movements = new Map<string, StockMovement>();
  private simulatedConflictsRemaining = 0;
  private onConflictCallback?: () => Promise<void> | void;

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
    const stored = this.balances.get(
      this.balanceKey(tenantId, warehouseId, productId),
    );
    if (!stored) {
      return null;
    }

    return StockBalance.reconstitute({
      tenantId: stored.tenantId,
      warehouseId: stored.warehouseId,
      productId: stored.productId,
      unit: stored.unit,
      onHand: stored.onHand,
      reserved: stored.reserved,
      version: stored.version,
    });
  }

  private isRunningConflictCallback = false;

  public async saveBalance(balance: StockBalance): Promise<void> {
    if (!this.isRunningConflictCallback && this.simulatedConflictsRemaining > 0) {
      this.simulatedConflictsRemaining--;
      if (this.onConflictCallback) {
        this.isRunningConflictCallback = true;
        try {
          await this.onConflictCallback();
        } finally {
          this.isRunningConflictCallback = false;
        }
      }
      throw new OptimisticLockError(
        'StockBalance',
        `${balance.warehouseId}:${balance.productId}`,
        balance.version,
      );
    }

    const key = this.balanceKey(
      balance.tenantId,
      balance.warehouseId,
      balance.productId,
    );
    const existing = this.balances.get(key);

    if (existing && existing.version !== balance.version) {
      throw new OptimisticLockError(
        'StockBalance',
        `${balance.warehouseId}:${balance.productId}`,
        balance.version,
      );
    }

    const nextVersion = existing ? existing.version + 1 : 1;
    this.balances.set(
      key,
      StockBalance.reconstitute({
        tenantId: balance.tenantId,
        warehouseId: balance.warehouseId,
        productId: balance.productId,
        unit: balance.unit,
        onHand: balance.onHand,
        reserved: balance.reserved,
        version: nextVersion,
      }),
    );
  }

  public async findMovementById(
    tenantId: string,
    movementId: string,
  ): Promise<StockMovement | null> {
    const stored = this.movements.get(this.movementKey(tenantId, movementId));
    if (!stored) {
      return null;
    }

    let isReversed = stored.isReversed;
    for (const m of this.movements.values()) {
      if (m.tenantId === tenantId && m.reversesMovementId === stored.id) {
        isReversed = true;
        break;
      }
    }

    return StockMovement.reconstitute({
      id: stored.id,
      tenantId: stored.tenantId,
      type: stored.type,
      warehouseId: stored.warehouseId,
      productId: stored.productId,
      quantity: stored.quantity,
      occurredAt: stored.occurredAt,
      reference: stored.reference,
      reversesMovementId: stored.reversesMovementId,
      isReversed,
      createdBy: stored.createdBy,
      note: stored.note,
    });
  }

  public async appendMovement(movement: StockMovement): Promise<void> {
    if (movement.reversesMovementId) {
      for (const existing of this.movements.values()) {
        if (
          existing.tenantId === movement.tenantId &&
          existing.reversesMovementId === movement.reversesMovementId
        ) {
          throw new MovementAlreadyReversedError(movement.reversesMovementId);
        }
      }
    }

    const key = this.movementKey(movement.tenantId, movement.id);
    this.movements.set(key, movement);
  }

  /**
   * Birim testlerinde OptimisticLockError ve Retry davranışını deterministik
   * olarak test etmek için sonraki N adet `saveBalance` çağrısında çakışma simüle eder.
   */
  public simulateOptimisticLockConflicts(
    count: number,
    onConflict?: () => Promise<void> | void,
  ): void {
    this.simulatedConflictsRemaining = count;
    this.onConflictCallback = onConflict;
  }

  public getAllMovements(): StockMovement[] {
    return Array.from(this.movements.values());
  }

  public getAllBalances(): StockBalance[] {
    return Array.from(this.balances.values());
  }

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
