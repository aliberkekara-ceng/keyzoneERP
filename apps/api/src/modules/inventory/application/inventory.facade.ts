import { Result } from '../../../shared/kernel/result.js';
import type { DomainError } from '../domain/errors/index.js';
import type {
  ConsumeReservationCommand,
  ConsumeReservationResult,
} from './commands/consume-reservation.handler.js';
import { ConsumeReservationHandler } from './commands/consume-reservation.handler.js';
import {
  ReleaseReservationHandler,
  type ReleaseReservationResult,
} from './commands/release-reservation.handler.js';
import type {
  ReserveStockCommand,
  ReserveStockResult,
} from './commands/reserve-stock.command.js';
import { ReserveStockHandler } from './commands/reserve-stock.handler.js';
import { GetStockBalanceHandler } from './queries/get-stock-balance.handler.js';

export interface AvailableQuantityDto {
  readonly amount: string;
  readonly unit: string | null;
}

/**
 * InventoryFacade (Modülün Tek Senkron Dış Yüzeyi — AGENTS.md §2.2, §2.6, MODULE_inventory §3)
 *
 * Diğer modüller (Sales, Purchasing, Accounting) Inventory'nin repository, entity veya
 * iç command/query handler'larına erişemez; senkron çağrılarda yalnızca bu Facade'i kullanır.
 */
export class InventoryFacade {
  constructor(
    private readonly getStockBalanceHandler: GetStockBalanceHandler,
    private readonly reserveStockHandler: ReserveStockHandler,
    private readonly releaseReservationHandler: ReleaseReservationHandler,
    private readonly consumeReservationHandler: ConsumeReservationHandler,
  ) {}

  public async getAvailableQuantity(
    tenantId: string,
    warehouseId: string,
    productId: string,
  ): Promise<Result<AvailableQuantityDto, DomainError>> {
    const balanceResult = await this.getStockBalanceHandler.execute({
      tenantId,
      warehouseId,
      productId,
    });

    if (balanceResult.isFailure) {
      return Result.fail(balanceResult.error);
    }

    if (!balanceResult.value) {
      return Result.ok({ amount: '0', unit: null });
    }

    return Result.ok({
      amount: balanceResult.value.available,
      unit: balanceResult.value.unit,
    });
  }

  public async reserveStock(
    command: ReserveStockCommand,
  ): Promise<Result<ReserveStockResult, DomainError>> {
    return this.reserveStockHandler.execute(command);
  }

  public async releaseReservation(
    reservationId: string,
    tenantId?: string,
  ): Promise<Result<ReleaseReservationResult, DomainError>> {
    return this.releaseReservationHandler.execute({
      tenantId,
      reservationId,
    });
  }

  public async consumeReservation(
    command: ConsumeReservationCommand,
  ): Promise<Result<ConsumeReservationResult, DomainError>> {
    return this.consumeReservationHandler.execute(command);
  }
}
