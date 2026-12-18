import { Result } from '../../../../shared/kernel/result.js';
import { StockBalance } from '../../domain/entities/stock-balance.entity.js';
import { StockPolicy } from '../../domain/services/stock-policy.service.js';
import { StockAdjusted } from '../../domain/events/stock-adjusted.event.js';
import {
  AdjustmentReasonRequiredError,
  DomainError,
  FutureMovementDateError,
  InsufficientPermissionError,
  MovementAlreadyReversedError,
  MovementNotFoundError,
  OptimisticLockError,
  WarehouseInactiveError,
  WarehouseNotFoundError,
} from '../../domain/errors/index.js';
import { WarehouseRepositoryPort } from '../ports/warehouse.repository.port.js';
import { StockRepositoryPort } from '../ports/stock.repository.port.js';
import { UnitOfWorkPort } from '../ports/unit-of-work.port.js';
import { ClockPort } from '../ports/clock.port.js';
import {
  CurrentTenantPort,
  InventoryPermissions,
} from '../ports/current-tenant.port.js';
import { ReverseMovementCommand } from './reverse-movement.command.js';
import { ReverseMovementResult } from './reverse-movement.result.js';
import { deriveIdempotentMovementId } from './idempotent-movement-id.util.js';

export interface ReverseMovementRetryOptions {
  readonly maxRetries?: number;
  readonly baseDelayMs?: number;
}

/**
 * ReverseMovementHandler
 *
 * Hatalı bir stok hareketini silmeden veya güncellemeden ters kayıtla (`reversesMovementId`)
 * nötrleyen Command Handler (AGENTS.md §5, MODULE_inventory §8.6 ve §13 Step 12).
 *
 * Kritik Kurallar:
 * 1. `inventory.stock.adjust` izni ve boş olmayan `reason` (iptal gerekçesi) zorunludur.
 * 2. Orijinal hareket (`stock_movements`) üzerinde ASLA `UPDATE` veya `DELETE` yapılmaz;
 *    `originalMovement.reverse(...)` ile tam zıt yönde yeni bir hareket `INSERT` edilir.
 * 3. Aynı hareket iki kez tersine çevrilemez (`MovementAlreadyReversedError`).
 * 4. Ters hareket bakiyeye (`StockBalance.apply`) uygulanır ve Outbox'a `StockAdjusted` event'i yazılır.
 */
export class ReverseMovementHandler {
  private readonly stockPolicy = new StockPolicy();
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;

  constructor(
    private readonly warehouseRepo: WarehouseRepositoryPort,
    private readonly stockRepo: StockRepositoryPort,
    private readonly unitOfWork: UnitOfWorkPort,
    private readonly clock: ClockPort,
    private readonly currentTenant: CurrentTenantPort,
    retryOptions?: ReverseMovementRetryOptions,
  ) {
    this.maxRetries = retryOptions?.maxRetries ?? 60;
    this.baseDelayMs = retryOptions?.baseDelayMs ?? 2;
  }

  public async execute(
    command: ReverseMovementCommand,
  ): Promise<Result<ReverseMovementResult, DomainError>> {
    // 1. Yetki kontrolü (`inventory.stock.adjust`)
    if (!this.currentTenant.hasPermission(InventoryPermissions.STOCK_ADJUST)) {
      return Result.fail(
        new InsufficientPermissionError(InventoryPermissions.STOCK_ADJUST),
      );
    }

    const tenantId = command.tenantId ?? this.currentTenant.getTenantId();
    const userId = this.currentTenant.getUserId();
    const now = this.clock.now();
    const occurredAt = command.occurredAt ?? now;

    // 2. Neden / Gerekçe zorunluluğu
    const trimmedReason = command.reason?.trim();
    if (!trimmedReason) {
      return Result.fail(new AdjustmentReasonRequiredError());
    }

    // 3. Tarih kuralı (Q4)
    if (occurredAt.getTime() > now.getTime()) {
      return Result.fail(new FutureMovementDateError(occurredAt, now));
    }

    if (
      command.occurredAt &&
      occurredAt.getTime() < now.getTime() &&
      !this.currentTenant.hasPermission(InventoryPermissions.STOCK_BACKDATE)
    ) {
      return Result.fail(
        new InsufficientPermissionError(InventoryPermissions.STOCK_BACKDATE),
      );
    }

    const deterministicReversalId = command.idempotencyKey?.trim()
      ? deriveIdempotentMovementId(
          tenantId,
          'REVERSE_MOVEMENT',
          command.idempotencyKey.trim(),
        )
      : undefined;

    // 4. Optimistic Locking + Retry ile Atomik Transaction
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        return await this.unitOfWork.execute(async () => {
          // 4a. Idempotency kontrolü
          if (deterministicReversalId) {
            const existingReversal = await this.stockRepo.findMovementById(
              tenantId,
              deterministicReversalId,
            );
            if (existingReversal) {
              const currentBalance = await this.stockRepo.findBalance(
                tenantId,
                existingReversal.warehouseId,
                existingReversal.productId,
              );
              return Result.ok({
                reversalMovementId: existingReversal.id,
                reversedMovementId:
                  existingReversal.reversesMovementId ?? command.movementId,
                reversalType: existingReversal.type,
                direction: existingReversal.direction,
                warehouseId: existingReversal.warehouseId,
                productId: existingReversal.productId,
                quantity: existingReversal.quantity.amount.toString(),
                unit: existingReversal.quantity.unit,
                reason: existingReversal.note ?? trimmedReason,
                createdBy: existingReversal.createdBy,
                onHandAfter: currentBalance?.onHand.toString() ?? '0',
                availableAfter:
                  currentBalance?.availableAmount.toString() ?? '0',
                occurredAt: existingReversal.occurredAt,
                idempotentReplay: true,
              });
            }
          }

          // 4b. Tersine çevrilecek orijinal hareketi yükle
          const originalMovement = await this.stockRepo.findMovementById(
            tenantId,
            command.movementId,
          );
          if (!originalMovement) {
            return Result.fail(new MovementNotFoundError(command.movementId));
          }

          // 4c. İlgili deponun aktifliğini doğrula
          const warehouse = await this.warehouseRepo.findById(
            tenantId,
            originalMovement.warehouseId,
          );
          if (!warehouse) {
            return Result.fail(
              new WarehouseNotFoundError(originalMovement.warehouseId),
            );
          }
          if (!warehouse.isActive) {
            return Result.fail(
              new WarehouseInactiveError(originalMovement.warehouseId),
            );
          }

          // 4d. Domain kuralı: Ters hareket üret (zaten tersine çevrilmişse MovementAlreadyReversedError döner)
          const reversalResult = originalMovement.reverse(
            deterministicReversalId,
            userId,
            trimmedReason,
            occurredAt,
          );
          if (reversalResult.isFailure) {
            return Result.fail(reversalResult.error);
          }
          const reversalMovement = reversalResult.value;

          // 4e. Bakiyeyi yükle ve ters hareketi uygula
          let balance = await this.stockRepo.findBalance(
            tenantId,
            warehouse.id,
            originalMovement.productId,
          );
          if (!balance) {
            const newBalanceResult = StockBalance.create({
              tenantId,
              warehouseId: warehouse.id,
              productId: originalMovement.productId,
              unit: originalMovement.quantity.unit,
            });
            if (newBalanceResult.isFailure) {
              return Result.fail(newBalanceResult.error);
            }
            balance = newBalanceResult.value;
          }

          const applyResult = balance.apply(
            reversalMovement,
            this.stockPolicy,
            warehouse.allowNegativeStock,
          );
          if (applyResult.isFailure) {
            return Result.fail(applyResult.error);
          }

          // 4f. Yalnızca bakiye güncellenir ve YENİ ters hareket INSERT edilir (orijinal harekete UPDATE atılmaz!)
          await this.stockRepo.saveBalance(balance);
          await this.stockRepo.appendMovement(reversalMovement);

          this.unitOfWork.collectEvents([
            new StockAdjusted(
              reversalMovement.id,
              tenantId,
              warehouse.id,
              reversalMovement.productId,
              reversalMovement.direction,
              {
                amount: reversalMovement.quantity.amount.toString(),
                unit: reversalMovement.quantity.unit,
              },
              trimmedReason,
              occurredAt,
            ),
          ]);

          return Result.ok({
            reversalMovementId: reversalMovement.id,
            reversedMovementId: originalMovement.id,
            reversalType: reversalMovement.type,
            direction: reversalMovement.direction,
            warehouseId: warehouse.id,
            productId: reversalMovement.productId,
            quantity: reversalMovement.quantity.amount.toString(),
            unit: reversalMovement.quantity.unit,
            reason: trimmedReason,
            createdBy: reversalMovement.createdBy,
            onHandAfter: balance.onHand.toString(),
            availableAfter: balance.availableAmount.toString(),
            occurredAt: reversalMovement.occurredAt,
            idempotentReplay: false,
          });
        });
      } catch (error) {
        if (error instanceof MovementAlreadyReversedError) {
          return Result.fail(error);
        }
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
      new OptimisticLockError('StockBalance', command.movementId, -1),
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
