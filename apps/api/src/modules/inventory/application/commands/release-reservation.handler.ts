import { Result } from '../../../../shared/kernel/result.js';
import {
  DomainError,
  InsufficientPermissionError,
  OptimisticLockError,
  ReservationNotFoundError,
} from '../../domain/errors/index.js';
import { StockRepositoryPort } from '../ports/stock.repository.port.js';
import { ReservationRepositoryPort } from '../ports/reservation.repository.port.js';
import { UnitOfWorkPort } from '../ports/unit-of-work.port.js';
import { ClockPort } from '../ports/clock.port.js';
import {
  CurrentTenantPort,
  InventoryPermissions,
} from '../ports/current-tenant.port.js';
import type { ReservationRetryOptions } from './reserve-stock.handler.js';

export interface ReleaseReservationCommand {
  readonly tenantId?: string;
  readonly reservationId: string;
}

export interface ReleaseReservationResult {
  readonly reservationId: string;
  readonly warehouseId: string;
  readonly productId: string;
  readonly releasedQuantity: string;
  readonly unit: string;
  readonly reservedAfter: string;
  readonly availableAfter: string;
}

/**
 * ReleaseReservationHandler
 *
 * Aktif bir rezervasyonu serbest bırakır (`ACTIVE -> RELEASED`), `StockBalance.reserved`
 * miktarını düşürerek kullanılabilir stoku geri kazandırır ve `StockReservationReleased` event'i üretir.
 */
export class ReleaseReservationHandler {
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;

  constructor(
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
    command: ReleaseReservationCommand,
  ): Promise<Result<ReleaseReservationResult, DomainError>> {
    if (!this.currentTenant.hasPermission(InventoryPermissions.STOCK_RESERVE)) {
      return Result.fail(
        new InsufficientPermissionError(InventoryPermissions.STOCK_RESERVE),
      );
    }

    const tenantId = command.tenantId ?? this.currentTenant.getTenantId();
    const now = this.clock.now();

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      try {
        return await this.unitOfWork.execute(async () => {
          const reservation = await this.reservationRepo.findById(
            tenantId,
            command.reservationId,
          );
          if (!reservation) {
            return Result.fail(
              new ReservationNotFoundError(command.reservationId),
            );
          }

          const releaseTransition = reservation.release(now);
          if (releaseTransition.isFailure) {
            return Result.fail(releaseTransition.error);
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

          const unreserveResult = balance.releaseReservation(
            reservation.quantity,
          );
          if (unreserveResult.isFailure) {
            return Result.fail(unreserveResult.error);
          }

          await this.stockRepo.saveBalance(balance);
          await this.reservationRepo.save(reservation);
          this.unitOfWork.collectEvents(reservation.pullDomainEvents());

          return Result.ok({
            reservationId: reservation.id,
            warehouseId: reservation.warehouseId,
            productId: reservation.productId,
            releasedQuantity: reservation.quantity.amount.toString(),
            unit: reservation.quantity.unit,
            reservedAfter: balance.reserved.toString(),
            availableAfter: balance.availableAmount.toString(),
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
