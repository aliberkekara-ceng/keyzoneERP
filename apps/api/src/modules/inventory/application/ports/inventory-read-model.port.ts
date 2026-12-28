/**
 * CQRS-lite Okuma Modeli (Read Model) Portu ve DTO Tanımları
 *
 * Kurallar (AGENTS.md §2.5, §6, §8):
 * - Sorgular domain katmanına (entity / value object) uğramaz; doğrudan DTO döner.
 * - Miktar alanları hassasiyet kaybını önlemek için string olarak taşınır.
 * - Büyük listeler cursor-based pagination ile sayfalanır.
 */

export const ALLOWED_MOVEMENT_TYPES = [
  'RECEIPT',
  'ISSUE',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
] as const;

export type StockMovementTypeDto = (typeof ALLOWED_MOVEMENT_TYPES)[number];

export interface WarehouseReadDto {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly isActive: boolean;
  readonly allowNegativeStock: boolean;
}

export interface ListWarehousesParams {
  readonly tenantId: string;
  readonly onlyActive?: boolean;
}

export interface StockBalanceReadDto {
  readonly warehouseId: string;
  readonly warehouseCode: string | null;
  readonly warehouseName: string | null;
  readonly productId: string;
  readonly unit: string;
  readonly onHand: string;
  readonly reserved: string;
  readonly available: string;
  readonly updatedAt: Date;
}

export interface StockMovementReadDto {
  readonly id: string;
  readonly type: StockMovementTypeDto;
  readonly direction: 'IN' | 'OUT';
  readonly warehouseId: string;
  readonly productId: string;
  readonly quantity: string;
  readonly unit: string;
  readonly occurredAt: Date;
  readonly referenceType: string | null;
  readonly referenceId: string | null;
  readonly reversesMovementId: string | null;
  readonly createdBy: string;
  readonly note: string | null;
  readonly createdAt: Date;
}

export interface CursorPaginatedResult<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
}

export interface StockBalanceCursorPayload {
  readonly warehouseId: string;
  readonly productId: string;
}

export interface StockMovementCursorPayload {
  readonly occurredAt: string;
  readonly id: string;
}

export interface FindStockBalanceParams {
  readonly tenantId: string;
  readonly warehouseId: string;
  readonly productId: string;
}

export interface ListStockBalancesParams {
  readonly tenantId: string;
  readonly warehouseId?: string;
  readonly productId?: string;
  readonly onlyPositive?: boolean;
  readonly cursor?: StockBalanceCursorPayload;
  readonly limit: number;
}

export interface ListStockMovementsParams {
  readonly tenantId: string;
  readonly warehouseId?: string;
  readonly productId?: string;
  readonly type?: StockMovementTypeDto;
  readonly fromOccurredAt?: Date;
  readonly toOccurredAt?: Date;
  readonly cursor?: StockMovementCursorPayload;
  readonly limit: number;
}

export interface InventoryReadModelPort {
  listWarehouses(
    params: ListWarehousesParams,
  ): Promise<readonly WarehouseReadDto[]>;

  findStockBalance(
    params: FindStockBalanceParams,
  ): Promise<StockBalanceReadDto | null>;

  listStockBalances(
    params: ListStockBalancesParams,
  ): Promise<CursorPaginatedResult<StockBalanceReadDto>>;

  listStockMovements(
    params: ListStockMovementsParams,
  ): Promise<CursorPaginatedResult<StockMovementReadDto>>;
}
