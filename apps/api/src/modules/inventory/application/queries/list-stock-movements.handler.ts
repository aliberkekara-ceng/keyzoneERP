import { Result } from '../../../../shared/kernel/result.js';
import {
  DomainError,
  InsufficientPermissionError,
  InvalidArgumentError,
} from '../../domain/errors/index.js';
import {
  CurrentTenantPort,
  InventoryPermissions,
} from '../ports/current-tenant.port.js';
import {
  ALLOWED_MOVEMENT_TYPES,
  type CursorPaginatedResult,
  type InventoryReadModelPort,
  type StockMovementCursorPayload,
  type StockMovementReadDto,
  type StockMovementTypeDto,
} from '../ports/inventory-read-model.port.js';
import type { ListStockMovementsQuery } from './list-stock-movements.query.js';
import {
  decodeStockMovementCursor,
  resolvePageLimit,
} from './pagination-cursor.util.js';

export class ListStockMovementsHandler {
  constructor(
    private readonly readModel: InventoryReadModelPort,
    private readonly currentTenant: CurrentTenantPort,
  ) {}

  public async execute(
    query: ListStockMovementsQuery,
  ): Promise<Result<CursorPaginatedResult<StockMovementReadDto>, DomainError>> {
    if (!this.currentTenant.hasPermission(InventoryPermissions.STOCK_READ)) {
      return Result.fail(
        new InsufficientPermissionError(InventoryPermissions.STOCK_READ),
      );
    }

    const limitResult = resolvePageLimit(query.limit);
    if (limitResult.isFailure) {
      return Result.fail(limitResult.error);
    }

    if (
      query.type !== undefined &&
      !(ALLOWED_MOVEMENT_TYPES as readonly string[]).includes(query.type)
    ) {
      return Result.fail(
        new InvalidArgumentError(
          `Invalid movement type filter: '${String(query.type)}'.`,
        ),
      );
    }

    if (
      query.fromOccurredAt &&
      query.toOccurredAt &&
      query.fromOccurredAt.getTime() > query.toOccurredAt.getTime()
    ) {
      return Result.fail(
        new InvalidArgumentError(
          'fromOccurredAt cannot be greater than toOccurredAt.',
        ),
      );
    }

    let decodedCursor: StockMovementCursorPayload | undefined;
    if (query.cursor !== undefined) {
      const cursorResult = decodeStockMovementCursor(query.cursor);
      if (cursorResult.isFailure) {
        return Result.fail(cursorResult.error);
      }
      decodedCursor = cursorResult.value;
    }

    const tenantId = query.tenantId ?? this.currentTenant.getTenantId();

    const page = await this.readModel.listStockMovements({
      tenantId,
      warehouseId: query.warehouseId?.trim() || undefined,
      productId: query.productId?.trim() || undefined,
      type: query.type as StockMovementTypeDto | undefined,
      fromOccurredAt: query.fromOccurredAt,
      toOccurredAt: query.toOccurredAt,
      cursor: decodedCursor,
      limit: limitResult.value,
    });

    return Result.ok(page);
  }
}
