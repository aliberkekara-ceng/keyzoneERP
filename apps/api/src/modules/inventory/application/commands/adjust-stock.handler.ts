import { Result } from '../../../../shared/kernel/result.js';
import { StockBalance } from '../../domain/entities/stock-balance.entity.js';
import { StockMovement } from '../../domain/entities/stock-movement.entity.js';
import { StockMovementType } from '../../domain/entities/stock-movement-type.enum.js';
import { Quantity } from '../../domain/value-objects/quantity.vo.js';
import { MovementReference } from '../../domain/value-objects/movement-reference.vo.js';
import { StockPolicy } from '../../domain/services/stock-policy.service.js';
import { StockAdjusted } from '../../domain/events/stock-adjusted.event.js';
import {
  AdjustmentReasonRequiredError,
  DomainError,
  FutureMovementDateError,
  InsufficientPermissionError,
  InvalidArgumentError,
  OptimisticLockError,
  ProductNotFoundError,
  WarehouseInactiveError,
  WarehouseNotFoundError,
} from '../../domain/errors/index.js';
import { WarehouseRepositoryPort } from '../ports/warehouse.repository.port.js';
import { StockRepositoryPort } from '../ports/stock.repository.port.js';
import { ProductLookupPort } from '../ports/product-lookup.port.js';
import { UnitOfWorkPort } from '../ports/unit-of-work.port.js';
import { ClockPort } from '../ports/clock.port.js';
import {
  CurrentTenantPort,
  InventoryPermissions,
} from '../ports/current-tenant.port.js';
import { AdjustStockCommand } from './adjust-stock.command.js';
import { AdjustStockResult } from './adjust-stock.result.js';
import { deriveIdempotentMovementId } from './idempotent-movement-id.util.js';

export interface AdjustStockRetryOptions {
  readonly maxRetries?: number;
  readonly baseDelayMs?: number;
}

/**
 * AdjustStockHandler
 *
 * Depoda fiziksel sayım farkı veya fire/hasar düzeltmesi (`ADJUSTMENT_IN` / `ADJUSTMENT_OUT`)
 * akışını orkestre eden Command Handler (MODULE_inventory §13 Step 12).
 *
 * Kritik Kurallar:
 * 1. `inventory.stock.adjust` izni zorunludur.
 * 2. Denetlenebilirlik gereği `reason` (gerekçe) alanı boş olamaz; harekette `note` ve `createdBy`
 *    alanları her zaman dolu kaydedilir.
 * 3. `ADJUSTMENT_OUT` hareketi deponun negatif stok politikasına (`allowNegativeStock`) ve
 *    rezerve stok sınırına tabidir.
 * 4. İşlem tamamlandığında aynı transaction içinde `StockAdjusted` domain event'i Outbox'a yazılır.
 */
export class AdjustStockHandler {
  private readonly stockPolicy = new StockPolicy();
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;

  constructor(
    private readonly warehouseRepo: WarehouseRepositoryPort,
    private readonly stockRepo: StockRepositoryPort,
    private readonly productLookup: ProductLookupPort,
    private readonly unitOfWork: UnitOfWorkPort,
    private readonly clock: ClockPort,
    private readonly currentTenant: CurrentTenantPort,
    retryOptions?: AdjustStockRetryOptions,
  ) {
    this.maxRetries = retryOptions?.maxRetries ?? 60;
    this.baseDelayMs = retryOptions?.baseDelayMs ?? 2;
  }

  public async execute(
    command: AdjustStockCommand,
  ): Promise<Result<AdjustStockResult, DomainError>> {
    // 1. Sayım düzeltme yetkisi kontrolü
    if (!this.currentTenant.hasPermission(InventoryPermissions.STOCK_ADJUST)) {
      return Result.fail(
        new InsufficientPermissionError(InventoryPermissions.STOCK_ADJUST),
      );
    }

    const tenantId = command.tenantId ?? this.currentTenant.getTenantId();
    const userId = this.currentTenant.getUserId();
    const now = this.clock.now();
    const occurredAt = command.occurredAt ?? now;

    // 2. Neden / Gerekçe zorunluluğu (Step 12: Denetlenebilirlik)
    const trimmedReason = command.reason?.trim();
    if (!trimmedReason) {
      return Result.fail(new AdjustmentReasonRequiredError());
    }

    // 3. Yön doğrulaması
    if (command.direction !== 'IN' && command.direction !== 'OUT') {
      return Result.fail(
        new InvalidArgumentError(
          `Adjustment direction must be 'IN' or 'OUT', received '${String(command.direction)}'.`,
        ),
      );
    }

    // 4. Tarih kuralı (Q4)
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

    // 5. Value Object doğrulamaları
    const quantityResult = Quantity.of(command.quantity, command.unit);
    if (quantityResult.isFailure) {
      return Result.fail(quantityResult.error);
    }
    const quantity = quantityResult.value;

    let reference: MovementReference | undefined;
    if (command.reference) {
      const refResult = MovementReference.of(
        command.reference.type,
        command.reference.id,
      );
      if (refResult.isFailure) {
        return Result.fail(refResult.error);
      }
      reference = refResult.value;
    }

    const deterministicMovementId = command.idempotencyKey?.trim()
      ? deriveIdempotentMovementId(
          tenantId,
          'ADJUST_STOCK',
          command.idempotencyKey.trim(),
        )
      : undefined;

    // 6. Depo ve Ürün doğrulamaları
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

    const movementType =
      command.direction === 'IN'
        ? StockMovementType.ADJUSTMENT_IN
        : StockMovementType.ADJUSTMENT_OUT;

    // 7. Optimistic Locking + Retry ile Atomik Transaction
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        return await this.unitOfWork.execute(async () => {
          if (deterministicMovementId) {
            const existingMovement = await this.stockRepo.findMovementById(
              tenantId,
              deterministicMovementId,
            );
            if (existingMovement) {
              const currentBalance = await this.stockRepo.findBalance(
                tenantId,
                existingMovement.warehouseId,
                existingMovement.productId,
              );
              return Result.ok({
                movementId: existingMovement.id,
                warehouseId: existingMovement.warehouseId,
                productId: existingMovement.productId,
                direction: existingMovement.direction,
                quantity: existingMovement.quantity.amount.toString(),
                unit: existingMovement.quantity.unit,
                reason: existingMovement.note ?? trimmedReason,
                createdBy: existingMovement.createdBy,
                onHandAfter: currentBalance?.onHand.toString() ?? '0',
                availableAfter:
                  currentBalance?.availableAmount.toString() ?? '0',
                occurredAt: existingMovement.occurredAt,
                idempotentReplay: true,
              });
            }
          }

          const movementResult = StockMovement.create({
            id: deterministicMovementId,
            tenantId,
            type: movementType,
            warehouseId: warehouse.id,
            productId: command.productId,
            quantity,
            occurredAt,
            reference,
            createdBy: userId,
            note: trimmedReason,
          });
          if (movementResult.isFailure) {
            return Result.fail(movementResult.error);
          }
          const movement = movementResult.value;

          let balance = await this.stockRepo.findBalance(
            tenantId,
            warehouse.id,
            command.productId,
          );
          if (!balance) {
            const newBalanceResult = StockBalance.create({
              tenantId,
              warehouseId: warehouse.id,
              productId: command.productId,
              unit: quantity.unit,
            });
            if (newBalanceResult.isFailure) {
              return Result.fail(newBalanceResult.error);
            }
            balance = newBalanceResult.value;
          }

          const applyResult = balance.apply(
            movement,
            this.stockPolicy,
            warehouse.allowNegativeStock,
          );
          if (applyResult.isFailure) {
            return Result.fail(applyResult.error);
          }

          await this.stockRepo.saveBalance(balance);
          await this.stockRepo.appendMovement(movement);

          this.unitOfWork.collectEvents([
            new StockAdjusted(
              movement.id,
              tenantId,
              warehouse.id,
              command.productId,
              command.direction,
              {
                amount: quantity.amount.toString(),
                unit: quantity.unit,
              },
              trimmedReason,
              occurredAt,
            ),
          ]);

          return Result.ok({
            movementId: movement.id,
            warehouseId: warehouse.id,
            productId: command.productId,
            direction: command.direction,
            quantity: quantity.amount.toString(),
            unit: quantity.unit,
            reason: trimmedReason,
            createdBy: movement.createdBy,
            onHandAfter: balance.onHand.toString(),
            availableAfter: balance.availableAmount.toString(),
            occurredAt: movement.occurredAt,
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
