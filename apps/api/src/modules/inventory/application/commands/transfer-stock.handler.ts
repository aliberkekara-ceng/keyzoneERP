import { Result } from '../../../../shared/kernel/result.js';
import { StockBalance } from '../../domain/entities/stock-balance.entity.js';
import { StockMovement } from '../../domain/entities/stock-movement.entity.js';
import { StockMovementType } from '../../domain/entities/stock-movement-type.enum.js';
import { Quantity } from '../../domain/value-objects/quantity.vo.js';
import { MovementReference } from '../../domain/value-objects/movement-reference.vo.js';
import { StockPolicy } from '../../domain/services/stock-policy.service.js';
import { StockTransferred } from '../../domain/events/stock-transferred.event.js';
import {
  DomainError,
  FutureMovementDateError,
  InsufficientPermissionError,
  OptimisticLockError,
  ProductNotFoundError,
  SameWarehouseTransferError,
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
import { TransferStockCommand } from './transfer-stock.command.js';
import { TransferStockResult } from './transfer-stock.result.js';
import { deriveIdempotentMovementId } from './idempotent-movement-id.util.js';

export interface TransferStockRetryOptions {
  readonly maxRetries?: number;
  readonly baseDelayMs?: number;
}

/**
 * TransferStockHandler
 *
 * İki depo arasında tek transaction içinde atomik stok transferi (`TRANSFER_OUT` + `TRANSFER_IN`)
 * gerçekleştiren Command Handler (MODULE_inventory §8.4 ve §13 Step 11).
 *
 * Kritik Tasarım Seçimleri:
 * 1. Atomiklik: Kaynak depodan çıkış ve hedef depoya giriş tek `UnitOfWork` içinde çalışır;
 *    kaynakta yetersiz stok veya hedefte birim uyuşmazlığı varsa hiçbir hareket yazılmaz.
 * 2. Ortak Referans: Her iki hareket aynı `MovementReference` (`STOCK_TRANSFER`) ile bağlanır.
 * 3. Tek Event: İki hareket oluşmasına rağmen Outbox'a yalnız tek bir `StockTransferred` event'i yazılır.
 * 4. Deadlock Önleme (Kilit Sırası): Karşılıklı eşzamanlı transferlerde (`A → B` ve `B → A`)
 *    döngüsel kilit beklemeyi (deadlock) önlemek için `saveBalance` (`UPDATE`) işlemleri
 *    her zaman `warehouseId` alfabetik sırasına göre çalıştırılır.
 */
export class TransferStockHandler {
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
    retryOptions?: TransferStockRetryOptions,
  ) {
    this.maxRetries = retryOptions?.maxRetries ?? 60;
    this.baseDelayMs = retryOptions?.baseDelayMs ?? 2;
  }

  public async execute(
    command: TransferStockCommand,
  ): Promise<Result<TransferStockResult, DomainError>> {
    // 1. Temel transfer yetkisi kontrolü
    if (!this.currentTenant.hasPermission(InventoryPermissions.STOCK_TRANSFER)) {
      return Result.fail(
        new InsufficientPermissionError(InventoryPermissions.STOCK_TRANSFER),
      );
    }

    const tenantId = command.tenantId ?? this.currentTenant.getTenantId();
    const userId = this.currentTenant.getUserId();
    const now = this.clock.now();
    const occurredAt = command.occurredAt ?? now;

    // 2. Tarih kuralı (Q4)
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

    // 3. Aynı depoya transfer kontrolü
    if (
      command.fromWarehouseId?.trim() &&
      command.fromWarehouseId.trim() === command.toWarehouseId?.trim()
    ) {
      return Result.fail(
        new SameWarehouseTransferError(command.fromWarehouseId.trim()),
      );
    }

    // 4. Value Object doğrulamaları
    const quantityResult = Quantity.of(command.quantity, command.unit);
    if (quantityResult.isFailure) {
      return Result.fail(quantityResult.error);
    }
    const quantity = quantityResult.value;

    const idempotencyKey = command.idempotencyKey?.trim();
    const deterministicOutId = idempotencyKey
      ? deriveIdempotentMovementId(tenantId, 'TRANSFER_STOCK_OUT', idempotencyKey)
      : undefined;
    const deterministicInId = idempotencyKey
      ? deriveIdempotentMovementId(tenantId, 'TRANSFER_STOCK_IN', idempotencyKey)
      : undefined;
    const defaultTransferRefId = idempotencyKey
      ? deriveIdempotentMovementId(tenantId, 'TRANSFER_STOCK_REF', idempotencyKey)
      : crypto.randomUUID();

    const refType = command.reference?.type ?? 'STOCK_TRANSFER';
    const refId = command.reference?.id ?? defaultTransferRefId;
    const refResult = MovementReference.of(refType, refId);
    if (refResult.isFailure) {
      return Result.fail(refResult.error);
    }
    const sharedReference = refResult.value;

    // 5. Kaynak depo, hedef depo ve ürün doğrulamaları
    const fromWarehouse = await this.warehouseRepo.findById(
      tenantId,
      command.fromWarehouseId,
    );
    if (!fromWarehouse) {
      return Result.fail(new WarehouseNotFoundError(command.fromWarehouseId));
    }
    if (!fromWarehouse.isActive) {
      return Result.fail(new WarehouseInactiveError(command.fromWarehouseId));
    }

    const toWarehouse = await this.warehouseRepo.findById(
      tenantId,
      command.toWarehouseId,
    );
    if (!toWarehouse) {
      return Result.fail(new WarehouseNotFoundError(command.toWarehouseId));
    }
    if (!toWarehouse.isActive) {
      return Result.fail(new WarehouseInactiveError(command.toWarehouseId));
    }

    const productExists = await this.productLookup.exists(
      tenantId,
      command.productId,
    );
    if (!productExists) {
      return Result.fail(new ProductNotFoundError(command.productId));
    }

    // 6. Optimistic Locking + Deterministik Kilit Sırası ile Atomik Transaction
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        return await this.unitOfWork.execute(async () => {
          if (deterministicOutId && deterministicInId) {
            const existingOut = await this.stockRepo.findMovementById(
              tenantId,
              deterministicOutId,
            );
            if (existingOut) {
              const fromBal = await this.stockRepo.findBalance(
                tenantId,
                fromWarehouse.id,
                command.productId,
              );
              const toBal = await this.stockRepo.findBalance(
                tenantId,
                toWarehouse.id,
                command.productId,
              );
              const existingRef = existingOut.reference ?? sharedReference;
              return Result.ok({
                transferReference: {
                  type: existingRef.type,
                  id: existingRef.id,
                },
                outMovementId: existingOut.id,
                inMovementId: deterministicInId,
                fromWarehouseId: fromWarehouse.id,
                toWarehouseId: toWarehouse.id,
                productId: command.productId,
                quantity: existingOut.quantity.amount.toString(),
                unit: existingOut.quantity.unit,
                fromOnHandAfter: fromBal?.onHand.toString() ?? '0',
                toOnHandAfter: toBal?.onHand.toString() ?? '0',
                occurredAt: existingOut.occurredAt,
                idempotentReplay: true,
              });
            }
          }

          // 6a. TRANSFER_OUT ve TRANSFER_IN hareketlerini aynı reference ile üret
          const outMovementResult = StockMovement.create({
            id: deterministicOutId,
            tenantId,
            type: StockMovementType.TRANSFER_OUT,
            warehouseId: fromWarehouse.id,
            productId: command.productId,
            quantity,
            occurredAt,
            reference: sharedReference,
            createdBy: userId,
            note: command.note,
          });
          if (outMovementResult.isFailure) {
            return Result.fail(outMovementResult.error);
          }
          const outMovement = outMovementResult.value;

          const inMovementResult = StockMovement.create({
            id: deterministicInId,
            tenantId,
            type: StockMovementType.TRANSFER_IN,
            warehouseId: toWarehouse.id,
            productId: command.productId,
            quantity,
            occurredAt,
            reference: sharedReference,
            createdBy: userId,
            note: command.note,
          });
          if (inMovementResult.isFailure) {
            return Result.fail(inMovementResult.error);
          }
          const inMovement = inMovementResult.value;

          // 6b. Kaynak ve hedef bakiyeleri yükle (yoksa 0 ile başlat)
          let fromBalance = await this.stockRepo.findBalance(
            tenantId,
            fromWarehouse.id,
            command.productId,
          );
          if (!fromBalance) {
            const createFromResult = StockBalance.create({
              tenantId,
              warehouseId: fromWarehouse.id,
              productId: command.productId,
              unit: quantity.unit,
            });
            if (createFromResult.isFailure) {
              return Result.fail(createFromResult.error);
            }
            fromBalance = createFromResult.value;
          }

          let toBalance = await this.stockRepo.findBalance(
            tenantId,
            toWarehouse.id,
            command.productId,
          );
          if (!toBalance) {
            const createToResult = StockBalance.create({
              tenantId,
              warehouseId: toWarehouse.id,
              productId: command.productId,
              unit: quantity.unit,
            });
            if (createToResult.isFailure) {
              return Result.fail(createToResult.error);
            }
            toBalance = createToResult.value;
          }

          // 6c. Her iki bakiyeye hareketleri uygula (biri bile hata verirse DB'ye hiç yazmadan çık)
          const applyOutResult = fromBalance.apply(
            outMovement,
            this.stockPolicy,
            fromWarehouse.allowNegativeStock,
          );
          if (applyOutResult.isFailure) {
            return Result.fail(applyOutResult.error);
          }

          const applyInResult = toBalance.apply(
            inMovement,
            this.stockPolicy,
            toWarehouse.allowNegativeStock,
          );
          if (applyInResult.isFailure) {
            return Result.fail(applyInResult.error);
          }

          // 6d. DEADLOCK ÖNLEME: Bakiyeleri her zaman warehouseId alfabetik sırasıyla kaydet
          const orderedBalances =
            fromWarehouse.id.localeCompare(toWarehouse.id) < 0
              ? [fromBalance, toBalance]
              : [toBalance, fromBalance];

          await this.stockRepo.saveBalance(orderedBalances[0]);
          await this.stockRepo.saveBalance(orderedBalances[1]);

          await this.stockRepo.appendMovement(outMovement);
          await this.stockRepo.appendMovement(inMovement);

          // 6e. Tek bir StockTransferred event'i topla
          this.unitOfWork.collectEvents([
            new StockTransferred(
              sharedReference.id,
              tenantId,
              fromWarehouse.id,
              toWarehouse.id,
              command.productId,
              {
                amount: quantity.amount.toString(),
                unit: quantity.unit,
              },
              occurredAt,
            ),
          ]);

          return Result.ok({
            transferReference: {
              type: sharedReference.type,
              id: sharedReference.id,
            },
            outMovementId: outMovement.id,
            inMovementId: inMovement.id,
            fromWarehouseId: fromWarehouse.id,
            toWarehouseId: toWarehouse.id,
            productId: command.productId,
            quantity: quantity.amount.toString(),
            unit: quantity.unit,
            fromOnHandAfter: fromBalance.onHand.toString(),
            toOnHandAfter: toBalance.onHand.toString(),
            occurredAt,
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
        `${command.fromWarehouseId}->${command.toWarehouseId}:${command.productId}`,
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
