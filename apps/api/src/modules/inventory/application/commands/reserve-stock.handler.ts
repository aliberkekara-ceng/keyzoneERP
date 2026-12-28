import { Result } from '../../../../shared/kernel/result.js';
import { Reservation } from '../../domain/entities/reservation.entity.js';
import { Quantity } from '../../domain/value-objects/quantity.vo.js';
import { MovementReference } from '../../domain/value-objects/movement-reference.vo.js';
import { StockPolicy } from '../../domain/services/stock-policy.service.js';
import {
  DomainError,
  InsufficientAvailableStockError,
  InsufficientPermissionError,
  OptimisticLockError,
  ProductNotFoundError,
  WarehouseInactiveError,
  WarehouseNotFoundError,
} from '../../domain/errors/index.js';
import { WarehouseRepositoryPort } from '../ports/warehouse.repository.port.js';
import { StockRepositoryPort } from '../ports/stock.repository.port.js';
import { ReservationRepositoryPort } from '../ports/reservation.repository.port.js';
import { ProductLookupPort } from '../ports/product-lookup.port.js';
import { UnitOfWorkPort } from '../ports/unit-of-work.port.js';
import { ClockPort } from '../ports/clock.port.js';
import {
  CurrentTenantPort,
  InventoryPermissions,
} from '../ports/current-tenant.port.js';
import {
  type ReserveStockCommand,
  type ReserveStockResult,
} from './reserve-stock.command.js';
import { deriveIdempotentMovementId } from './idempotent-movement-id.util.js';

export interface ReservationRetryOptions {
  readonly maxRetries?: number;
  readonly baseDelayMs?: number;
}

/**
 * ReserveStockHandler
 *
 * Kullanılabilir (`onHand - reserved`) stok üzerinden belirli bir referansa (ör. satış siparişi)
 * stok ayırır (MODULE_inventory §8.3, §13 Step 15).
 * - Fiziksel `onHand` değişmez; `reserved` artar ve `available` azalır.
 * - Eşzamanlı rezervasyonlarda `StockBalance.version` Optimistic Locking + Retry (ADR-0010) ile
 *   kullanılabilir miktarın aşılması engellenir.
 */
export class ReserveStockHandler {
  private readonly stockPolicy = new StockPolicy();
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;

  constructor(
    private readonly warehouseRepo: WarehouseRepositoryPort,
    private readonly stockRepo: StockRepositoryPort,
    private readonly reservationRepo: ReservationRepositoryPort,
    private readonly productLookup: ProductLookupPort,
    private readonly unitOfWork: UnitOfWorkPort,
    private readonly clock: ClockPort,
    private readonly currentTenant: CurrentTenantPort,
    retryOptions?: ReservationRetryOptions,
  ) {
    this.maxRetries = retryOptions?.maxRetries ?? 60;
    this.baseDelayMs = retryOptions?.baseDelayMs ?? 2;
  }

  public async execute(
    command: ReserveStockCommand,
  ): Promise<Result<ReserveStockResult, DomainError>> {
    if (!this.currentTenant.hasPermission(InventoryPermissions.STOCK_RESERVE)) {
      return Result.fail(
        new InsufficientPermissionError(InventoryPermissions.STOCK_RESERVE),
      );
    }

    const tenantId = command.tenantId ?? this.currentTenant.getTenantId();
    const now = this.clock.now();

    const quantityResult = Quantity.of(command.quantity, command.unit);
    if (quantityResult.isFailure) {
      return Result.fail(quantityResult.error);
    }
    const quantity = quantityResult.value;

    const refResult = MovementReference.of(
      command.reference?.type,
      command.reference?.id,
    );
    if (refResult.isFailure) {
      return Result.fail(refResult.error);
    }
    const reference = refResult.value;

    const deterministicReservationId = command.idempotencyKey?.trim()
      ? deriveIdempotentMovementId(
          tenantId,
          'RESERVE_STOCK',
          command.idempotencyKey.trim(),
        )
      : undefined;

    const warehouse = await this.warehouseRepo.findById(
      tenantId,
      command.warehouseId,
    );
    if (!warehouse) {
      return Result.fail(new WarehouseNotFoundError(command.warehouseId));
    }
    if (!warehouse.isActive) {
      return Result.fail(new WarehouseInactiveError(command.warehouseId));
    }

    const productExists = await this.productLookup.exists(
      tenantId,
      command.productId,
    );
    if (!productExists) {
      return Result.fail(new ProductNotFoundError(command.productId));
    }

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        return await this.unitOfWork.execute(async () => {
          if (deterministicReservationId) {
            const existing = await this.reservationRepo.findById(
              tenantId,
              deterministicReservationId,
            );
            if (existing) {
              const bal = await this.stockRepo.findBalance(
                tenantId,
                existing.warehouseId,
                existing.productId,
              );
              return Result.ok({
                reservationId: existing.id,
                warehouseId: existing.warehouseId,
                productId: existing.productId,
                quantity: existing.quantity.amount.toString(),
                unit: existing.quantity.unit,
                status: existing.status,
                expiresAt: existing.expiresAt,
                reservedAfter: bal?.reserved.toString() ?? '0',
                availableAfter: bal?.availableAmount.toString() ?? '0',
                idempotentReplay: true,
              });
            }
          }

          const reservationResult = Reservation.create({
            id: deterministicReservationId,
            tenantId,
            warehouseId: warehouse.id,
            productId: command.productId,
            quantity,
            reference,
            expiresAt: command.expiresAt ?? null,
            occurredAt: now,
          });
          if (reservationResult.isFailure) {
            return Result.fail(reservationResult.error);
          }
          const reservation = reservationResult.value;

          const balance = await this.stockRepo.findBalance(
            tenantId,
            warehouse.id,
            command.productId,
          );
          if (!balance) {
            return Result.fail(
              new InsufficientAvailableStockError(
                warehouse.id,
                command.productId,
                quantity.toString(),
                `0 ${quantity.unit}`,
              ),
            );
          }

          const reserveResult = balance.reserve(quantity, this.stockPolicy);
          if (reserveResult.isFailure) {
            return Result.fail(reserveResult.error);
          }

          await this.stockRepo.saveBalance(balance);
          await this.reservationRepo.save(reservation);
          this.unitOfWork.collectEvents(reservation.pullDomainEvents());

          return Result.ok({
            reservationId: reservation.id,
            warehouseId: warehouse.id,
            productId: command.productId,
            quantity: quantity.amount.toString(),
            unit: quantity.unit,
            status: reservation.status,
            expiresAt: reservation.expiresAt,
            reservedAfter: balance.reserved.toString(),
            availableAfter: balance.availableAmount.toString(),
            idempotentReplay: false,
          });
        });
      } catch (error) {
        if (error instanceof OptimisticLockError && attempt < this.maxRetries) {
          await this.delayWithJitter(attempt);
          continue;
        }
        if (error instanceof OptimisticLockError) {
          return Result.fail(error);
        }
        throw error;
      }
    }

    return Result.fail(
      new OptimisticLockError(
        'StockBalance',
        `${command.warehouseId}:${command.productId}`,
        -1,
      ),
    );
  }

  private async delayWithJitter(attempt: number): Promise<void> {
    if (this.baseDelayMs <= 0) {
      return;
    }
    const maxWait = this.baseDelayMs * Math.min(attempt + 1, 10);
    const waitMs = Math.floor(Math.random() * maxWait) + 1;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }
}
