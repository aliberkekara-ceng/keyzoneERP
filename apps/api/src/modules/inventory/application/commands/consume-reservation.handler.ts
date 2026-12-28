import { Result } from '../../../../shared/kernel/result.js';
import { StockMovement } from '../../domain/entities/stock-movement.entity.js';
import { StockMovementType } from '../../domain/entities/stock-movement-type.enum.js';
import { StockPolicy } from '../../domain/services/stock-policy.service.js';
import { StockIssued } from '../../domain/events/stock-issued.event.js';
import {
  DomainError,
  FutureMovementDateError,
  InsufficientPermissionError,
  OptimisticLockError,
  ReservationNotFoundError,
  WarehouseInactiveError,
  WarehouseNotFoundError,
} from '../../domain/errors/index.js';
import { WarehouseRepositoryPort } from '../ports/warehouse.repository.port.js';
import { StockRepositoryPort } from '../ports/stock.repository.port.js';
import { ReservationRepositoryPort } from '../ports/reservation.repository.port.js';
import { UnitOfWorkPort } from '../ports/unit-of-work.port.js';
import { ClockPort } from '../ports/clock.port.js';
import {
  CurrentTenantPort,
  InventoryPermissions,
} from '../ports/current-tenant.port.js';
import { deriveIdempotentMovementId } from './idempotent-movement-id.util.js';
import type { ReservationRetryOptions } from './reserve-stock.handler.js';

export interface ConsumeReservationCommand {
  readonly tenantId?: string;
  readonly reservationId: string;
  readonly occurredAt?: Date;
  readonly note?: string;
  readonly idempotencyKey?: string;
}

export interface ConsumeReservationResult {
  readonly reservationId: string;
  readonly movementId: string;
  readonly warehouseId: string;
  readonly productId: string;
  readonly quantity: string;
  readonly unit: string;
  readonly onHandAfter: string;
  readonly reservedAfter: string;
  readonly availableAfter: string;
  readonly occurredAt: Date;
  readonly idempotentReplay: boolean;
}

/**
 * ConsumeReservationHandler
 *
 * Aktif bir rezervasyonu gerçek stok çıkışıyla (`ISSUE`) atomik olarak tüketir (Step 15 & Q3).
 *
 * Tek Transaction İçindeki Sıra:
 * 1. Rezervasyon yüklenir; `ACTIVE` değilse veya `expiresAt` süresi dolmuşsa (Q3) reddedilir.
 * 2. Rezervasyonla aynı referans ve miktarda `ISSUE` stok hareketi üretilir.
 * 3. `balance.releaseReservation(qty)` ile bloke çözülür ve hemen ardından `balance.apply(issueMovement)`
 *    ile fiziksel `onHand` düşülür (`available` tutarlı kalır, `onHand` ve `reserved` eşzamanlı azalır).
 * 4. Hem `StockReservationConsumed` hem de `StockIssued` event'leri aynı transaction'da Outbox'a yazılır.
 */
export class ConsumeReservationHandler {
  private readonly stockPolicy = new StockPolicy();
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;

  constructor(
    private readonly warehouseRepo: WarehouseRepositoryPort,
    private readonly stockRepo: StockRepositoryPort,
    private readonly reservationRepo: ReservationRepositoryPort,
    private readonly unitOfWork: UnitOfWorkPort,
    private readonly clock: ClockPort,
    private readonly currentTenant: CurrentTenantPort,
    retryOptions?: ReservationRetryOptions,
  ) {
    this.maxRetries = retryOptions?.maxRetries ?? 60;
    this.baseDelayMs = retryOptions?.baseDelayMs ?? 2;
  }

  public async execute(
    command: ConsumeReservationCommand,
  ): Promise<Result<ConsumeReservationResult, DomainError>> {
    if (
      !this.currentTenant.hasPermission(InventoryPermissions.STOCK_ISSUE) &&
      !this.currentTenant.hasPermission(InventoryPermissions.STOCK_RESERVE)
    ) {
      return Result.fail(
        new InsufficientPermissionError(InventoryPermissions.STOCK_ISSUE),
      );
    }

    const tenantId = command.tenantId ?? this.currentTenant.getTenantId();
    const userId = this.currentTenant.getUserId();
    const now = this.clock.now();
    const occurredAt = command.occurredAt ?? now;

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

    const deterministicMovementId = command.idempotencyKey?.trim()
      ? deriveIdempotentMovementId(
          tenantId,
          'CONSUME_RESERVATION',
          command.idempotencyKey.trim(),
        )
      : undefined;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        return await this.unitOfWork.execute(async () => {
          if (deterministicMovementId) {
            const existingMovement = await this.stockRepo.findMovementById(
              tenantId,
              deterministicMovementId,
            );
            if (existingMovement) {
              const bal = await this.stockRepo.findBalance(
                tenantId,
                existingMovement.warehouseId,
                existingMovement.productId,
              );
              return Result.ok({
                reservationId: command.reservationId,
                movementId: existingMovement.id,
                warehouseId: existingMovement.warehouseId,
                productId: existingMovement.productId,
                quantity: existingMovement.quantity.amount.toString(),
                unit: existingMovement.quantity.unit,
                onHandAfter: bal?.onHand.toString() ?? '0',
                reservedAfter: bal?.reserved.toString() ?? '0',
                availableAfter: bal?.availableAmount.toString() ?? '0',
                occurredAt: existingMovement.occurredAt,
                idempotentReplay: true,
              });
            }
          }

          const reservation = await this.reservationRepo.findById(
            tenantId,
            command.reservationId,
          );
          if (!reservation) {
            return Result.fail(
              new ReservationNotFoundError(command.reservationId),
            );
          }

          const warehouse = await this.warehouseRepo.findById(
            tenantId,
            reservation.warehouseId,
          );
          if (!warehouse) {
            return Result.fail(
              new WarehouseNotFoundError(reservation.warehouseId),
            );
          }
          if (!warehouse.isActive) {
            return Result.fail(
              new WarehouseInactiveError(reservation.warehouseId),
            );
          }

          const movementResult = StockMovement.create({
            id: deterministicMovementId,
            tenantId,
            type: StockMovementType.ISSUE,
            warehouseId: reservation.warehouseId,
            productId: reservation.productId,
            quantity: reservation.quantity,
            occurredAt,
            reference: reservation.reference,
            createdBy: userId,
            note: command.note ?? `Consumed reservation ${reservation.id}`,
          });
          if (movementResult.isFailure) {
            return Result.fail(movementResult.error);
          }
          const issueMovement = movementResult.value;

          // Q3 & State Machine: ACTIVE değilse veya expiresAt geçmişse (now) hata döner
          const consumeResult = reservation.consume(issueMovement.id, now);
          if (consumeResult.isFailure) {
            return Result.fail(consumeResult.error);
          }

          const balance = await this.stockRepo.findBalance(
            tenantId,
            reservation.warehouseId,
            reservation.productId,
          );
          if (!balance) {
            return Result.fail(
              new ReservationNotFoundError(command.reservationId),
            );
          }

          // Önce rezerve bloke çözülür, ardından aynı miktar fiziksel onHand'den düşülür
          const unreserveResult = balance.releaseReservation(
            reservation.quantity,
          );
          if (unreserveResult.isFailure) {
            return Result.fail(unreserveResult.error);
          }

          const applyResult = balance.apply(
            issueMovement,
            this.stockPolicy,
            warehouse.allowNegativeStock,
          );
          if (applyResult.isFailure) {
            return Result.fail(applyResult.error);
          }

          await this.stockRepo.saveBalance(balance);
          await this.reservationRepo.save(reservation);
          await this.stockRepo.appendMovement(issueMovement);

          this.unitOfWork.collectEvents([
            ...reservation.pullDomainEvents(),
            new StockIssued(
              issueMovement.id,
              tenantId,
              reservation.warehouseId,
              reservation.productId,
              {
                amount: reservation.quantity.amount.toString(),
                unit: reservation.quantity.unit,
              },
              {
                type: reservation.reference.type,
                id: reservation.reference.id,
              },
              occurredAt,
            ),
          ]);

          return Result.ok({
            reservationId: reservation.id,
            movementId: issueMovement.id,
            warehouseId: reservation.warehouseId,
            productId: reservation.productId,
            quantity: reservation.quantity.amount.toString(),
            unit: reservation.quantity.unit,
            onHandAfter: balance.onHand.toString(),
            reservedAfter: balance.reserved.toString(),
            availableAfter: balance.availableAmount.toString(),
            occurredAt: issueMovement.occurredAt,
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
      new OptimisticLockError('Reservation', command.reservationId, -1),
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
