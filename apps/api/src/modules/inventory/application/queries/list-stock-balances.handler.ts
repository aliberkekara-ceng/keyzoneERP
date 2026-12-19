import { Result } from '../../../../shared/kernel/result.js';
import {
  DomainError,
  InsufficientPermissionError,
} from '../../domain/errors/index.js';
import {
  CurrentTenantPort,
  InventoryPermissions,
} from '../ports/current-tenant.port.js';
import type {
  CursorPaginatedResult,
  InventoryReadModelPort,
  StockBalanceCursorPayload,
  StockBalanceReadDto,
} from '../ports/inventory-read-model.port.js';
import type { ListStockBalancesQuery } from './list-stock-balances.query.js';
import {
  decodeStockBalanceCursor,
  resolvePageLimit,
} from './pagination-cursor.util.js';

export class ListStockBalancesHandler {
  constructor(
    private readonly readModel: InventoryReadModelPort,
    private readonly currentTenant: CurrentTenantPort,
  ) {}

  public async execute(
    query: ListStockBalancesQuery,
  ): Promise<Result<CursorPaginatedResult<StockBalanceReadDto>, DomainError>> {
    if (!this.currentTenant.hasPermission(InventoryPermissions.STOCK_READ)) {
      return Result.fail(
        new InsufficientPermissionError(InventoryPermissions.STOCK_READ),
      );
    }

    const limitResult = resolvePageLimit(query.limit);
    if (limitResult.isFailure) {
      return Result.fail(limitResult.error);
    }

    let decodedCursor: StockBalanceCursorPayload | undefined;
    if (query.cursor !== undefined) {
      const cursorResult = decodeStockBalanceCursor(query.cursor);
      if (cursorResult.isFailure) {
        return Result.fail(cursorResult.error);
      }
      decodedCursor = cursorResult.value;
    }

    const tenantId = query.tenantId ?? this.currentTenant.getTenantId();

    const page = await this.readModel.listStockBalances({
      tenantId,
      warehouseId: query.warehouseId?.trim() || undefined,
      productId: query.productId?.trim() || undefined,
      onlyPositive: query.onlyPositive ?? false,
      cursor: decodedCursor,
      limit: limitResult.value,
    });

    return Result.ok(page);
  }
}
