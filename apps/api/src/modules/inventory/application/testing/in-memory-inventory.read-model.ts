import type {
  CursorPaginatedResult,
  FindStockBalanceParams,
  InventoryReadModelPort,
  ListStockBalancesParams,
  ListStockMovementsParams,
  ListWarehousesParams,
  StockBalanceReadDto,
  StockMovementReadDto,
  WarehouseReadDto,
} from '../ports/inventory-read-model.port.js';
import { encodeCursor } from '../queries/pagination-cursor.util.js';

interface TenantScopedWarehouse extends WarehouseReadDto {
  readonly tenantId: string;
}

interface TenantScopedBalance extends StockBalanceReadDto {
  readonly tenantId: string;
}

interface TenantScopedMovement extends StockMovementReadDto {
  readonly tenantId: string;
}

/**
 * InMemoryInventoryReadModel
 *
 * YALNIZCA query handler birim testlerinde kullanılan bellek-içi sahte okuma modeli.
 * Gerçek SQL ve indeks doğrulamaları Testcontainers entegrasyon testlerinde yapılır.
 */
export class InMemoryInventoryReadModel implements InventoryReadModelPort {
  private readonly warehouses: TenantScopedWarehouse[] = [];
  private readonly balances: TenantScopedBalance[] = [];
  private readonly movements: TenantScopedMovement[] = [];

  public seedWarehouse(record: TenantScopedWarehouse): void {
    this.warehouses.push(record);
  }

  public async listWarehouses(
    params: ListWarehousesParams,
  ): Promise<readonly WarehouseReadDto[]> {
    return this.warehouses
      .filter(
        (w) =>
          w.tenantId === params.tenantId &&
          (!params.onlyActive || w.isActive),
      )
      .sort((a, b) => a.code.localeCompare(b.code))
      .map(({ tenantId: _tenantId, ...dto }) => dto);
  }

  public seedBalance(record: TenantScopedBalance): void {
    this.balances.push(record);
  }

  public seedMovement(record: TenantScopedMovement): void {
    this.movements.push(record);
  }

  public async findStockBalance(
    params: FindStockBalanceParams,
  ): Promise<StockBalanceReadDto | null> {
    const found = this.balances.find(
      (b) =>
        b.tenantId === params.tenantId &&
        b.warehouseId === params.warehouseId &&
        b.productId === params.productId,
    );
    if (!found) {
      return null;
    }
    const { tenantId: _tenantId, ...dto } = found;
    return dto;
  }

  public async listStockBalances(
    params: ListStockBalancesParams,
  ): Promise<CursorPaginatedResult<StockBalanceReadDto>> {
    const filtered = this.balances
      .filter((b) => {
        if (b.tenantId !== params.tenantId) return false;
        if (params.warehouseId && b.warehouseId !== params.warehouseId) {
          return false;
        }
        if (params.productId && b.productId !== params.productId) return false;
        if (params.onlyPositive && Number(b.onHand) <= 0) return false;
        if (params.cursor) {
          const isAfter =
            b.warehouseId > params.cursor.warehouseId ||
            (b.warehouseId === params.cursor.warehouseId &&
              b.productId > params.cursor.productId);
          if (!isAfter) return false;
        }
        return true;
      })
      .sort((a, b) =>
        a.warehouseId !== b.warehouseId
          ? a.warehouseId.localeCompare(b.warehouseId)
          : a.productId.localeCompare(b.productId),
      );

    const hasMore = filtered.length > params.limit;
    const sliced = hasMore ? filtered.slice(0, params.limit) : filtered;
    const items = sliced.map(({ tenantId: _tenantId, ...dto }) => dto);
    const last = items.at(-1);

    return {
      items,
      hasMore,
      nextCursor:
        hasMore && last
          ? encodeCursor({
              warehouseId: last.warehouseId,
              productId: last.productId,
            })
          : null,
    };
  }

  public async listStockMovements(
    params: ListStockMovementsParams,
  ): Promise<CursorPaginatedResult<StockMovementReadDto>> {
    const cursorTime = params.cursor
      ? new Date(params.cursor.occurredAt).getTime()
      : undefined;

    const filtered = this.movements
      .filter((m) => {
        if (m.tenantId !== params.tenantId) return false;
        if (params.warehouseId && m.warehouseId !== params.warehouseId) {
          return false;
        }
        if (params.productId && m.productId !== params.productId) return false;
        if (params.type && m.type !== params.type) return false;
        if (
          params.fromOccurredAt &&
          m.occurredAt.getTime() < params.fromOccurredAt.getTime()
        ) {
          return false;
        }
        if (
          params.toOccurredAt &&
          m.occurredAt.getTime() > params.toOccurredAt.getTime()
        ) {
          return false;
        }
        if (params.cursor && cursorTime !== undefined) {
          const mTime = m.occurredAt.getTime();
          const isBefore =
            mTime < cursorTime ||
            (mTime === cursorTime && m.id < params.cursor.id);
          if (!isBefore) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const diff = b.occurredAt.getTime() - a.occurredAt.getTime();
        if (diff !== 0) return diff;
        return b.id.localeCompare(a.id);
      });

    const hasMore = filtered.length > params.limit;
    const sliced = hasMore ? filtered.slice(0, params.limit) : filtered;
    const items = sliced.map(({ tenantId: _tenantId, ...dto }) => dto);
    const last = items.at(-1);

    return {
      items,
      hasMore,
      nextCursor:
        hasMore && last
          ? encodeCursor({
              occurredAt: last.occurredAt.toISOString(),
              id: last.id,
            })
          : null,
    };
  }
}
