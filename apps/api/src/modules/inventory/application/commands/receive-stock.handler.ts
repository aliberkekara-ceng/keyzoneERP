import { createHash } from 'node:crypto';
import { Result } from '../../../../shared/kernel/result.js';
import { StockBalance } from '../../domain/entities/stock-balance.entity.js';
import { StockMovement } from '../../domain/entities/stock-movement.entity.js';
import { StockMovementType } from '../../domain/entities/stock-movement-type.enum.js';
import { Quantity } from '../../domain/value-objects/quantity.vo.js';
import { MovementReference } from '../../domain/value-objects/movement-reference.vo.js';
import { StockPolicy } from '../../domain/services/stock-policy.service.js';
import { StockReceived } from '../../domain/events/stock-received.event.js';
import {
  DomainError,
  FutureMovementDateError,
  InsufficientPermissionError,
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
import { ReceiveStockCommand } from './receive-stock.command.js';
import { ReceiveStockResult } from './receive-stock.result.js';

/**
 * ReceiveStockHandler
 *
 * Depoya mal/stok girişi (RECEIPT) akışını orkestre eden Command Handler.
 * Akış:
 * 1. Yetki kontrolü (`inventory.stock.receive` ve geçmiş tarihliyse `inventory.stock.backdate`)
 * 2. Tarih ve Value Object doğrulamaları (`Quantity`, `MovementReference`)
 * 3. Idempotency kontrolü (aynı `idempotencyKey` ile gelen istekte mevcut hareketi döndür)
 * 4. Depo varlık/aktiflik ve ürün varlık (`ProductLookupPort`) kontrolü
 * 5. Tek transaction (`UnitOfWork`) içinde: `StockMovement` + `StockBalance.apply` + `StockReceived` event'i
 */
export class ReceiveStockHandler {
  private readonly stockPolicy = new StockPolicy();

  constructor(
    private readonly warehouseRepo: WarehouseRepositoryPort,
    private readonly stockRepo: StockRepositoryPort,
    private readonly productLookup: ProductLookupPort,
    private readonly unitOfWork: UnitOfWorkPort,
    private readonly clock: ClockPort,
    private readonly currentTenant: CurrentTenantPort,
  ) {}

  public async execute(
    command: ReceiveStockCommand,
  ): Promise<Result<ReceiveStockResult, DomainError>> {
    // 1. Temel stok giriş yetkisi kontrolü
    if (!this.currentTenant.hasPermission(InventoryPermissions.STOCK_RECEIVE)) {
      return Result.fail(
        new InsufficientPermissionError(InventoryPermissions.STOCK_RECEIVE),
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

    // 5. Atomik Transaction: Idempotency kontrolü + Movement + Balance + Outbox Event
    return this.unitOfWork.execute(async () => {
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
            onHandAfter:
              currentBalance?.onHand.toString() ??
              existingMovement.quantity.amount.toString(),
            availableAfter:
              currentBalance?.availableAmount.toString() ??
              existingMovement.quantity.amount.toString(),
            occurredAt: existingMovement.occurredAt,
            idempotentReplay: true,
          });
        }
      }

      const movementResult = StockMovement.create({
        id: deterministicMovementId,
        tenantId,
        type: StockMovementType.RECEIPT,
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

      await this.stockRepo.appendMovement(movement);
      await this.stockRepo.saveBalance(balance);

      this.unitOfWork.collectEvents([
        new StockReceived(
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
  }

  /**
   * (tenantId, idempotencyKey) çiftinden deterministik bir UUID üretir.
   * Bu sayede şemaya ekstra kolon eklemeden `stock_movements` tablosunun
   * birincil anahtarı (PK) üzerinden hem uygulama hem veritabanı seviyesinde
   * mükerrer hareket oluşumu engellenir.
   */
  private deriveIdempotentMovementId(
    tenantId: string,
    idempotencyKey: string,
  ): string {
    const hash = createHash('sha256')
      .update(`${tenantId}:RECEIVE_STOCK:${idempotencyKey}`)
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
