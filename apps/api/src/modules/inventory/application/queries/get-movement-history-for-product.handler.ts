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
import type {
  CursorPaginatedResult,
  InventoryReadModelPort,
  StockMovementCursorPayload,
  StockMovementReadDto,
} from '../ports/inventory-read-model.port.js';
import type { GetMovementHistoryForProductQuery } from './get-movement-history-for-product.query.js';
import {
  decodeStockMovementCursor,
  resolvePageLimit,
} from './pagination-cursor.util.js';

export class GetMovementHistoryForProductHandler {
  constructor(
    private readonly readModel: InventoryReadModelPort,
    private readonly currentTenant: CurrentTenantPort,
  ) {}

  public async execute(
    query: GetMovementHistoryForProductQuery,
  ): Promise<Result<CursorPaginatedResult<StockMovementReadDto>, DomainError>> {
    if (!this.currentTenant.hasPermission(InventoryPermissions.STOCK_READ)) {
      return Result.fail(
        new InsufficientPermissionError(InventoryPermissions.STOCK_READ),
      );
    }

    const productId = query.productId?.trim();
    if (!productId) {
      return Result.fail(new InvalidArgumentError('Product ID is required.'));
    }

    const limitResult = resolvePageLimit(query.limit);
    if (limitResult.isFailure) {
      return Result.fail(limitResult.error);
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
      productId,
      warehouseId: query.warehouseId?.trim() || undefined,
      fromOccurredAt: query.fromOccurredAt,
      toOccurredAt: query.toOccurredAt,
      cursor: decodedCursor,
      limit: limitResult.value,
    });

    return Result.ok(page);
  }
}
