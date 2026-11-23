import { createHash } from 'node:crypto';
import { Result } from '../../../../shared/kernel/result.js';
import { StockBalance } from '../../domain/entities/stock-balance.entity.js';
import { StockMovement } from '../../domain/entities/stock-movement.entity.js';
import { StockMovementType } from '../../domain/entities/stock-movement-type.enum.js';
import { Quantity } from '../../domain/value-objects/quantity.vo.js';
import { MovementReference } from '../../domain/value-objects/movement-reference.vo.js';
import { StockPolicy } from '../../domain/services/stock-policy.service.js';
import { StockIssued } from '../../domain/events/stock-issued.event.js';
import {
  DomainError,
  FutureMovementDateError,
  InsufficientPermissionError,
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
import { IssueStockCommand } from './issue-stock.command.js';
import { IssueStockResult } from './issue-stock.result.js';

export interface IssueStockRetryOptions {
  readonly maxRetries?: number;
  readonly baseDelayMs?: number;
}

/**
 * IssueStockHandler
 *
 * Depodan stok çıkışı (ISSUE) akışını ve eşzamanlılık (concurrency) kontrolünü
 * orkestre eden Command Handler (ADR-0010).
 *
 * Eşzamanlılık Stratejisi (ADR-0010):
 * - `StockBalance` güncellenirken `version` tabanlı Optimistic Locking uygulanır.
 * - Başka bir işlem aynı anda bakiyeyi değiştirdiyse `OptimisticLockError` fırlatılır ve
 *   o denemenin transaction'ı geri alınır (`ROLLBACK`).
 * - Handler `OptimisticLockError` hatasını yakalar, kısa bir jitter gecikmesiyle yeni bir
 *   transaction açarak güncel bakiyeyi yeniden okur ve domain kurallarını (`balance.apply`) tekrar işletir.
 */
export class IssueStockHandler {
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
    retryOptions?: IssueStockRetryOptions,
  ) {
    this.maxRetries = retryOptions?.maxRetries ?? 60;
    this.baseDelayMs = retryOptions?.baseDelayMs ?? 2;
  }

  public async execute(
    command: IssueStockCommand,
  ): Promise<Result<IssueStockResult, DomainError>> {
    // 1. Temel stok çıkış yetkisi kontrolü
    if (!this.currentTenant.hasPermission(InventoryPermissions.STOCK_ISSUE)) {
      return Result.fail(
        new InsufficientPermissionError(InventoryPermissions.STOCK_ISSUE),
      );
    }

    const tenantId = command.tenantId ?? this.currentTenant.getTenantId();
    const userId = this.currentTenant.getUserId();
    const now = this.clock.now();
    const occurredAt = command.occurredAt ?? now;

    // 2. Tarih kuralı (Q4): İleri tarih yasak; geçmiş tarih özel izin gerektirir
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

    // 3. Value Object doğrulamaları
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
      ? this.deriveIdempotentMovementId(tenantId, command.idempotencyKey.trim())
      : undefined;

    // 4. Depo ve Ürün doğrulamaları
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

    // 5. Optimistic Locking + Retry Döngüsü (ADR-0010)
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
                quantity: existingMovement.quantity.amount.toString(),
                unit: existingMovement.quantity.unit,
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
            type: StockMovementType.ISSUE,
            warehouseId: warehouse.id,
            productId: command.productId,
            quantity,
            occurredAt,
            reference,
            createdBy: userId,
            note: command.note,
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

          // Önce bakiye (version kontrolü) kaydedilir; çakışma varsa hareket hiç INSERT edilmeden rollback olur
          await this.stockRepo.saveBalance(balance);
          await this.stockRepo.appendMovement(movement);

          this.unitOfWork.collectEvents([
            new StockIssued(
              movement.id,
              tenantId,
              warehouse.id,
              command.productId,
              {
                amount: quantity.amount.toString(),
                unit: quantity.unit,
              },
              reference
                ? {
                    type: reference.type,
                    id: reference.id,
                  }
                : null,
              occurredAt,
            ),
          ]);

          return Result.ok({
            movementId: movement.id,
            warehouseId: warehouse.id,
            productId: command.productId,
            quantity: quantity.amount.toString(),
            unit: quantity.unit,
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

  private deriveIdempotentMovementId(
    tenantId: string,
    idempotencyKey: string,
  ): string {
    const hash = createHash('sha256')
      .update(`${tenantId}:ISSUE_STOCK:${idempotencyKey}`)
      .digest('hex');

    return [
      hash.slice(0, 8),
      hash.slice(8, 12),
      `5${hash.slice(13, 16)}`,
      `8${hash.slice(17, 20)}`,
      hash.slice(20, 32),
    ].join('-');
  }
}
