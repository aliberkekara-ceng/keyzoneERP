import { Prisma, type PrismaClient } from '@prisma/client';
import type {
  CursorPaginatedResult,
  FindStockBalanceParams,
  InventoryReadModelPort,
  ListStockBalancesParams,
  ListStockMovementsParams,
  ListWarehousesParams,
  StockBalanceReadDto,
  StockMovementReadDto,
  StockMovementTypeDto,
  WarehouseReadDto,
} from '../../application/ports/inventory-read-model.port.js';
import { encodeCursor } from '../../application/queries/pagination-cursor.util.js';
import { PrismaTransactionContext } from '../persistence/prisma-transaction-context.js';

interface WarehouseRow {
  id: string;
  code: string;
  name: string;
  is_active: boolean;
  allow_negative_stock: boolean;
}

interface StockBalanceRow {
  warehouse_id: string;
  warehouse_code: string | null;
  warehouse_name: string | null;
  product_id: string;
  unit_code: string;
  on_hand: Prisma.Decimal | string;
  reserved: Prisma.Decimal | string;
  available: Prisma.Decimal | string;
  updated_at: Date;
}

interface StockMovementRow {
  id: string;
  type: StockMovementTypeDto;
  warehouse_id: string;
  product_id: string;
  quantity: Prisma.Decimal | string;
  unit_code: string;
  occurred_at: Date;
  reference_type: string | null;
  reference_id: string | null;
  reverses_movement_id: string | null;
  created_by: string;
  note: string | null;
  created_at: Date;
}

/**
 * PrismaInventoryReadModel (CQRS-lite Okuma Modeli)
 *
 * Kurallar (AGENTS.md §2.5, §6):
 * - Domain katmanına (Entity / Value Object) uğramaz; doğrudan DTO döner.
 * - Tüm `$queryRaw` sorguları `Prisma.sql` ile parametrelidir; string birleştirme (concatenation) yasaktır.
 * - Aktif bir transaction yoksa kısa bir okuma transaction'ı içinde `app.current_tenant_id` ayarlanarak
 *   hem uygulama katmanı `WHERE tenant_id = ...` filtresi hem de PostgreSQL RLS birlikte işletilir.
 */
export class PrismaInventoryReadModel implements InventoryReadModelPort {
  constructor(private readonly prisma: PrismaClient) {}

  public async listWarehouses(
    params: ListWarehousesParams,
  ): Promise<readonly WarehouseReadDto[]> {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`w.tenant_id = ${params.tenantId}`,
    ];
    if (params.onlyActive) {
      conditions.push(Prisma.sql`w.is_active = true`);
    }

    const sql = Prisma.sql`
      SELECT
        w.id,
        w.code,
        w.name,
        w.is_active,
        w.allow_negative_stock
      FROM inventory.warehouses w
      WHERE ${Prisma.join(conditions, ' AND ')}
      ORDER BY w.code ASC
    `;

    const rows = await this.queryWithTenantContext<WarehouseRow>(
      params.tenantId,
      sql,
    );

    return rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      isActive: row.is_active,
      allowNegativeStock: row.allow_negative_stock,
    }));
  }

  public async findStockBalance(
    params: FindStockBalanceParams,
  ): Promise<StockBalanceReadDto | null> {
    const sql = Prisma.sql`
      SELECT
        sb.warehouse_id,
        w.code AS warehouse_code,
        w.name AS warehouse_name,
        sb.product_id,
        sb.unit_code,
        sb.on_hand,
        sb.reserved,
        GREATEST(sb.on_hand - sb.reserved, 0) AS available,
        sb.updated_at
      FROM inventory.stock_balances sb
      LEFT JOIN inventory.warehouses w
        ON w.tenant_id = sb.tenant_id AND w.id = sb.warehouse_id
      WHERE sb.tenant_id = ${params.tenantId}
        AND sb.warehouse_id = ${params.warehouseId}
        AND sb.product_id = ${params.productId}
      LIMIT 1
    `;

    const rows = await this.queryWithTenantContext<StockBalanceRow>(
      params.tenantId,
      sql,
    );

    if (rows.length === 0) {
      return null;
    }

    return this.toStockBalanceDto(rows[0]);
  }

  public buildListStockBalancesSql(params: ListStockBalancesParams): Prisma.Sql {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`sb.tenant_id = ${params.tenantId}`,
    ];

    if (params.warehouseId) {
      conditions.push(Prisma.sql`sb.warehouse_id = ${params.warehouseId}`);
    }

    if (params.productId) {
      conditions.push(Prisma.sql`sb.product_id = ${params.productId}`);
    }

    if (params.onlyPositive) {
      conditions.push(Prisma.sql`sb.on_hand > 0`);
    }

    if (params.cursor) {
      conditions.push(
        Prisma.sql`(sb.warehouse_id, sb.product_id) > (${params.cursor.warehouseId}, ${params.cursor.productId})`,
      );
    }

    const fetchLimit = params.limit + 1;

    return Prisma.sql`
      SELECT
        sb.warehouse_id,
        w.code AS warehouse_code,
        w.name AS warehouse_name,
        sb.product_id,
        sb.unit_code,
        sb.on_hand,
        sb.reserved,
        GREATEST(sb.on_hand - sb.reserved, 0) AS available,
        sb.updated_at
      FROM inventory.stock_balances sb
      LEFT JOIN inventory.warehouses w
        ON w.tenant_id = sb.tenant_id AND w.id = sb.warehouse_id
      WHERE ${Prisma.join(conditions, ' AND ')}
      ORDER BY sb.warehouse_id ASC, sb.product_id ASC
      LIMIT ${fetchLimit}
    `;
  }

  public async listStockBalances(
    params: ListStockBalancesParams,
  ): Promise<CursorPaginatedResult<StockBalanceReadDto>> {
    const sql = this.buildListStockBalancesSql(params);
    const rows = await this.queryWithTenantContext<StockBalanceRow>(
      params.tenantId,
      sql,
    );

    const hasMore = rows.length > params.limit;
    const pageRows = hasMore ? rows.slice(0, params.limit) : rows;
    const items = pageRows.map((row) => this.toStockBalanceDto(row));

    const lastItem = items.at(-1);
    const nextCursor =
      hasMore && lastItem
        ? encodeCursor({
            warehouseId: lastItem.warehouseId,
            productId: lastItem.productId,
          })
        : null;

    return {
      items,
      nextCursor,
      hasMore,
    };
  }

  public buildListStockMovementsSql(
    params: ListStockMovementsParams,
  ): Prisma.Sql {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`sm.tenant_id = ${params.tenantId}`,
    ];

    if (params.warehouseId) {
      conditions.push(Prisma.sql`sm.warehouse_id = ${params.warehouseId}`);
    }

    if (params.productId) {
      conditions.push(Prisma.sql`sm.product_id = ${params.productId}`);
    }

    if (params.type) {
      conditions.push(Prisma.sql`sm.type = ${params.type}`);
    }

    if (params.fromOccurredAt) {
      conditions.push(Prisma.sql`sm.occurred_at >= ${params.fromOccurredAt}`);
    }

    if (params.toOccurredAt) {
      conditions.push(Prisma.sql`sm.occurred_at <= ${params.toOccurredAt}`);
    }

    if (params.cursor) {
      const cursorDate = new Date(params.cursor.occurredAt);
      conditions.push(
        Prisma.sql`sm.occurred_at <= ${cursorDate} AND (sm.occurred_at < ${cursorDate} OR sm.id < ${params.cursor.id})`,
      );
    }

    const fetchLimit = params.limit + 1;

    return Prisma.sql`
      SELECT
        sm.id,
        sm.type,
        sm.warehouse_id,
        sm.product_id,
        sm.quantity,
        sm.unit_code,
        sm.occurred_at,
        sm.reference_type,
        sm.reference_id,
        sm.reverses_movement_id,
        sm.created_by,
        sm.note,
        sm.created_at
      FROM inventory.stock_movements sm
      WHERE ${Prisma.join(conditions, ' AND ')}
      ORDER BY sm.occurred_at DESC, sm.id DESC
      LIMIT ${fetchLimit}
    `;
  }

  public async listStockMovements(
    params: ListStockMovementsParams,
  ): Promise<CursorPaginatedResult<StockMovementReadDto>> {
    const sql = this.buildListStockMovementsSql(params);
    const rows = await this.queryWithTenantContext<StockMovementRow>(
      params.tenantId,
      sql,
    );

    const hasMore = rows.length > params.limit;
    const pageRows = hasMore ? rows.slice(0, params.limit) : rows;
    const items = pageRows.map((row) => this.toStockMovementDto(row));

    const lastItem = items.at(-1);
    const nextCursor =
      hasMore && lastItem
        ? encodeCursor({
            occurredAt: lastItem.occurredAt.toISOString(),
            id: lastItem.id,
          })
        : null;

    return {
      items,
      nextCursor,
      hasMore,
    };
  }

  private async queryWithTenantContext<TRow>(
    tenantId: string,
    sql: Prisma.Sql,
  ): Promise<TRow[]> {
    const existingTx = PrismaTransactionContext.getStore();
    if (existingTx) {
      return existingTx.$queryRaw<TRow[]>(sql);
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`;
      return tx.$queryRaw<TRow[]>(sql);
    });
  }

  private toStockBalanceDto(row: StockBalanceRow): StockBalanceReadDto {
    return {
      warehouseId: row.warehouse_id,
      warehouseCode: row.warehouse_code,
      warehouseName: row.warehouse_name,
      productId: row.product_id,
      unit: row.unit_code,
      onHand: this.formatDecimal(row.on_hand),
      reserved: this.formatDecimal(row.reserved),
      available: this.formatDecimal(row.available),
      updatedAt: row.updated_at,
    };
  }

  private toStockMovementDto(row: StockMovementRow): StockMovementReadDto {
    return {
      id: row.id,
      type: row.type,
      direction: this.resolveDirection(row.type),
      warehouseId: row.warehouse_id,
      productId: row.product_id,
      quantity: this.formatDecimal(row.quantity),
      unit: row.unit_code,
      occurredAt: row.occurred_at,
      referenceType: row.reference_type,
      referenceId: row.reference_id,
      reversesMovementId: row.reverses_movement_id,
      createdBy: row.created_by,
      note: row.note,
      createdAt: row.created_at,
    };
  }

  private resolveDirection(type: StockMovementTypeDto): 'IN' | 'OUT' {
    return type === 'RECEIPT' ||
      type === 'TRANSFER_IN' ||
      type === 'ADJUSTMENT_IN'
      ? 'IN'
      : 'OUT';
  }

  private formatDecimal(value: Prisma.Decimal | string): string {
    return new Prisma.Decimal(value.toString()).toString();
  }
}
