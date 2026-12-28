import { describe, it, expect, beforeEach } from 'vitest';
import {
  InsufficientPermissionError,
  InvalidArgumentError,
} from '../../domain/errors/index.js';
import { InventoryPermissions } from '../ports/current-tenant.port.js';
import { FakeCurrentTenant } from '../testing/fake-current-tenant.js';
import { InMemoryInventoryReadModel } from '../testing/in-memory-inventory.read-model.js';
import { GetStockBalanceHandler } from './get-stock-balance.handler.js';
import { ListStockBalancesHandler } from './list-stock-balances.handler.js';
import { ListStockMovementsHandler } from './list-stock-movements.handler.js';
import { GetMovementHistoryForProductHandler } from './get-movement-history-for-product.handler.js';
import { ListWarehousesHandler } from './list-warehouses.handler.js';

describe('Inventory Query Handlers (Unit - CQRS-lite)', () => {
  let readModel: InMemoryInventoryReadModel;
  let currentTenant: FakeCurrentTenant;
  let listWarehousesHandler: ListWarehousesHandler;
  let getBalanceHandler: GetStockBalanceHandler;
  let listBalancesHandler: ListStockBalancesHandler;
  let listMovementsHandler: ListStockMovementsHandler;
  let productHistoryHandler: GetMovementHistoryForProductHandler;

  const tenantA = 'tenant-alpha';
  const tenantB = 'tenant-beta';
  const baseDate = new Date('2026-12-19T10:00:00.000Z');

  beforeEach(() => {
    readModel = new InMemoryInventoryReadModel();
    currentTenant = new FakeCurrentTenant(tenantA, 'user-reader-01', [
      InventoryPermissions.STOCK_READ,
    ]);

    listWarehousesHandler = new ListWarehousesHandler(readModel, currentTenant);
    getBalanceHandler = new GetStockBalanceHandler(readModel, currentTenant);
    listBalancesHandler = new ListStockBalancesHandler(
      readModel,
      currentTenant,
    );
    listMovementsHandler = new ListStockMovementsHandler(
      readModel,
      currentTenant,
    );
    productHistoryHandler = new GetMovementHistoryForProductHandler(
      readModel,
      currentTenant,
    );

    readModel.seedBalance({
      tenantId: tenantA,
      warehouseId: 'wh-01',
      warehouseCode: 'WH-01',
      warehouseName: 'Merkez Depo',
      productId: 'prod-01',
      unit: 'ADET',
      onHand: '100',
      reserved: '25',
      available: '75',
      updatedAt: baseDate,
    });
    readModel.seedBalance({
      tenantId: tenantA,
      warehouseId: 'wh-01',
      warehouseCode: 'WH-01',
      warehouseName: 'Merkez Depo',
      productId: 'prod-02',
      unit: 'KG',
      onHand: '0',
      reserved: '0',
      available: '0',
      updatedAt: baseDate,
    });
    readModel.seedBalance({
      tenantId: tenantB,
      warehouseId: 'wh-01',
      warehouseCode: 'WH-B1',
      warehouseName: 'Başka Tenant Deposu',
      productId: 'prod-01',
      unit: 'ADET',
      onHand: '999',
      reserved: '0',
      available: '999',
      updatedAt: baseDate,
    });

    for (let i = 1; i <= 5; i++) {
      readModel.seedMovement({
        tenantId: tenantA,
        id: `mov-0${i}`,
        type: i % 2 === 1 ? 'RECEIPT' : 'ISSUE',
        direction: i % 2 === 1 ? 'IN' : 'OUT',
        warehouseId: 'wh-01',
        productId: 'prod-01',
        quantity: String(i * 10),
        unit: 'ADET',
        occurredAt: new Date(baseDate.getTime() + i * 60_000),
        referenceType: null,
        referenceId: null,
        reversesMovementId: null,
        createdBy: 'user-1',
        note: null,
        createdAt: new Date(baseDate.getTime() + i * 60_000),
      });
    }
  });

  it('should enforce inventory.stock.read permission across all 4 query handlers', async () => {
    currentTenant.setPermissions([]);

    const r1 = await getBalanceHandler.execute({
      warehouseId: 'wh-01',
      productId: 'prod-01',
    });
    const r2 = await listBalancesHandler.execute({});
    const r3 = await listMovementsHandler.execute({});
    const r4 = await productHistoryHandler.execute({ productId: 'prod-01' });

    expect(r1.isFailure && r1.error).toBeInstanceOf(
      InsufficientPermissionError,
    );
    expect(r2.isFailure && r2.error).toBeInstanceOf(
      InsufficientPermissionError,
    );
    expect(r3.isFailure && r3.error).toBeInstanceOf(
      InsufficientPermissionError,
    );
    expect(r4.isFailure && r4.error).toBeInstanceOf(
      InsufficientPermissionError,
    );
  });

  it('should return DTO for GetStockBalance and isolate tenants', async () => {
    const found = await getBalanceHandler.execute({
      warehouseId: 'wh-01',
      productId: 'prod-01',
    });

    expect(found.isSuccess).toBe(true);
    expect(found.value?.onHand).toBe('100');
    expect(found.value?.reserved).toBe('25');
    expect(found.value?.available).toBe('75');

    const missing = await getBalanceHandler.execute({
      warehouseId: 'wh-01',
      productId: 'prod-non-existent',
    });
    expect(missing.isSuccess).toBe(true);
    expect(missing.value).toBeNull();
  });

  it('should filter ListStockBalances by onlyPositive and paginate with cursor', async () => {
    const positiveOnly = await listBalancesHandler.execute({
      onlyPositive: true,
    });
    expect(positiveOnly.isSuccess).toBe(true);
    expect(positiveOnly.value.items).toHaveLength(1);
    expect(positiveOnly.value.items[0].productId).toBe('prod-01');

    const page1 = await listBalancesHandler.execute({ limit: 1 });
    expect(page1.isSuccess).toBe(true);
    expect(page1.value.items).toHaveLength(1);
    expect(page1.value.hasMore).toBe(true);
    expect(page1.value.nextCursor).not.toBeNull();

    const page2 = await listBalancesHandler.execute({
      limit: 1,
      cursor: page1.value.nextCursor!,
    });
    expect(page2.isSuccess).toBe(true);
    expect(page2.value.items).toHaveLength(1);
    expect(page2.value.items[0].productId).toBe('prod-02');
    expect(page2.value.hasMore).toBe(false);
    expect(page2.value.nextCursor).toBeNull();
  });

  it('should paginate ListStockMovements in descending occurredAt order without duplicates or gaps', async () => {
    const page1 = await listMovementsHandler.execute({ limit: 2 });
    expect(page1.isSuccess).toBe(true);
    expect(page1.value.items.map((m) => m.id)).toEqual(['mov-05', 'mov-04']);
    expect(page1.value.hasMore).toBe(true);

    const page2 = await listMovementsHandler.execute({
      limit: 2,
      cursor: page1.value.nextCursor!,
    });
    expect(page2.isSuccess).toBe(true);
    expect(page2.value.items.map((m) => m.id)).toEqual(['mov-03', 'mov-02']);
    expect(page2.value.hasMore).toBe(true);

    const page3 = await listMovementsHandler.execute({
      limit: 2,
      cursor: page2.value.nextCursor!,
    });
    expect(page3.isSuccess).toBe(true);
    expect(page3.value.items.map((m) => m.id)).toEqual(['mov-01']);
    expect(page3.value.hasMore).toBe(false);
    expect(page3.value.nextCursor).toBeNull();
  });

  it('should reject invalid cursor, out-of-range page limits, and inverted date ranges', async () => {
    const badLimit = await listMovementsHandler.execute({ limit: 500 });
    expect(badLimit.isFailure && badLimit.error).toBeInstanceOf(
      InvalidArgumentError,
    );

    const badCursor = await listMovementsHandler.execute({
      cursor: 'not-a-valid-cursor',
    });
    expect(badCursor.isFailure && badCursor.error).toBeInstanceOf(
      InvalidArgumentError,
    );

    const badDates = await productHistoryHandler.execute({
      productId: 'prod-01',
      fromOccurredAt: new Date('2026-12-20T00:00:00.000Z'),
      toOccurredAt: new Date('2026-12-19T00:00:00.000Z'),
    });
    expect(badDates.isFailure && badDates.error).toBeInstanceOf(
      InvalidArgumentError,
    );
  });

  it('should enforce warehouse.read permission, filter onlyActive, and isolate tenants in ListWarehousesHandler', async () => {
    readModel.seedWarehouse({
      tenantId: tenantA,
      id: 'wh-a1',
      code: 'WH-IST',
      name: 'İstanbul Depo',
      isActive: true,
      allowNegativeStock: false,
    });
    readModel.seedWarehouse({
      tenantId: tenantA,
      id: 'wh-a2',
      code: 'WH-OLD',
      name: 'Eski Depo',
      isActive: false,
      allowNegativeStock: false,
    });
    readModel.seedWarehouse({
      tenantId: tenantB,
      id: 'wh-b1',
      code: 'WH-BETA',
      name: 'Beta Depo',
      isActive: true,
      allowNegativeStock: true,
    });

    const denied = await listWarehousesHandler.execute({});
    expect(denied.isFailure && denied.error).toBeInstanceOf(
      InsufficientPermissionError,
    );

    currentTenant.setPermissions([InventoryPermissions.WAREHOUSE_READ]);
    const activeOnly = await listWarehousesHandler.execute({ onlyActive: true });
    expect(activeOnly.isSuccess).toBe(true);
    expect(activeOnly.value.map((w) => w.code)).toEqual(['WH-IST']);

    const allTenantA = await listWarehousesHandler.execute({
      onlyActive: false,
    });
    expect(allTenantA.isSuccess).toBe(true);
    expect(allTenantA.value.map((w) => w.code)).toEqual(['WH-IST', 'WH-OLD']);
  });
});
