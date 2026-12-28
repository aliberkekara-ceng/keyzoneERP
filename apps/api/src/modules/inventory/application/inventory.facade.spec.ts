import { describe, it, expect } from 'vitest';
import * as InventoryPublicApi from '../index.js';
import { InventoryFacade } from './inventory.facade.js';
import { ReceiveStockHandler } from './commands/receive-stock.handler.js';
import { ReserveStockHandler } from './commands/reserve-stock.handler.js';
import { ReleaseReservationHandler } from './commands/release-reservation.handler.js';
import { ConsumeReservationHandler } from './commands/consume-reservation.handler.js';
import { GetStockBalanceHandler } from './queries/get-stock-balance.handler.js';
import { InMemoryWarehouseRepository } from './testing/in-memory-warehouse.repository.js';
import { InMemoryStockRepository } from './testing/in-memory-stock.repository.js';
import { InMemoryReservationRepository } from './testing/in-memory-reservation.repository.js';
import { SyncUnitOfWork } from './testing/sync-unit-of-work.js';
import { FixedClock } from './testing/fixed-clock.js';
import { FakeCurrentTenant } from './testing/fake-current-tenant.js';
import { ProductLookupStubAdapter } from '../infrastructure/adapters/product-lookup.stub.adapter.js';
import { InventoryPermissions } from './ports/current-tenant.port.js';
import { Warehouse } from '../domain/entities/warehouse.entity.js';
import { WarehouseCode } from '../domain/value-objects/warehouse-code.vo.js';
import type {
  FindStockBalanceParams,
  InventoryReadModelPort,
} from './ports/inventory-read-model.port.js';

describe('InventoryFacade & Module Public API Surface (Step 15.2)', () => {
  it('should expose ONLY InventoryModule, InventoryFacade, and Domain Events on index.ts (no internal entities, repositories, or handlers)', () => {
    const exportedKeys = Object.keys(InventoryPublicApi).sort();

    expect(exportedKeys).toEqual(
      [
        'InventoryFacade',
        'InventoryModule',
        'StockAdjusted',
        'StockIssued',
        'StockReceived',
        'StockReservationConsumed',
        'StockReservationReleased',
        'StockReserved',
        'StockTransferred',
        'WarehouseCreated',
        'WarehouseDeactivated',
      ].sort(),
    );

    // İç detayların kesinlikle sızmadığını açıkça doğrula
    expect(exportedKeys).not.toContain('INVENTORY_TOKENS');
    expect(exportedKeys).not.toContain('Warehouse');
    expect(exportedKeys).not.toContain('StockBalance');
    expect(exportedKeys).not.toContain('PrismaStockRepository');
    expect(exportedKeys).not.toContain('ReceiveStockHandler');
  });

  it('should execute getAvailableQuantity -> reserveStock -> releaseReservation / consumeReservation via InventoryFacade', async () => {
    const tenantId = 'tenant-facade-01';
    const now = new Date('2026-12-28T11:00:00.000Z');
    const warehouseRepo = new InMemoryWarehouseRepository();
    const stockRepo = new InMemoryStockRepository();
    const reservationRepo = new InMemoryReservationRepository();
    const uow = new SyncUnitOfWork();
    const clock = new FixedClock(now);
    const lookup = new ProductLookupStubAdapter();
    const currentTenant = new FakeCurrentTenant(tenantId, 'user-sales', [
      InventoryPermissions.STOCK_READ,
      InventoryPermissions.STOCK_RECEIVE,
      InventoryPermissions.STOCK_RESERVE,
      InventoryPermissions.STOCK_ISSUE,
    ]);

    const simpleReadModel: InventoryReadModelPort = {
      async listWarehouses() {
        return [];
      },
      async findStockBalance(params: FindStockBalanceParams) {
        const b = await stockRepo.findBalance(
          params.tenantId,
          params.warehouseId,
          params.productId,
        );
        if (!b) return null;
        return {
          warehouseId: b.warehouseId,
          warehouseCode: 'WH-01',
          warehouseName: 'Ana Depo',
          productId: b.productId,
          unit: b.unit,
          onHand: b.onHand.toString(),
          reserved: b.reserved.toString(),
          available: b.availableAmount.toString(),
          updatedAt: now,
        };
      },
      async listStockBalances() {
        return { items: [], nextCursor: null, hasMore: false };
      },
      async listStockMovements() {
        return { items: [], nextCursor: null, hasMore: false };
      },
    };

    const wh = Warehouse.create({
      tenantId,
      code: WarehouseCode.of('WH-01').value,
      name: 'Ana Depo',
      createdAt: now,
    }).value;
    wh.pullDomainEvents();
    await warehouseRepo.save(wh);

    const receive = new ReceiveStockHandler(
      warehouseRepo,
      stockRepo,
      lookup,
      uow,
      clock,
      currentTenant,
    );

    const facade = new InventoryFacade(
      new GetStockBalanceHandler(simpleReadModel, currentTenant),
      new ReserveStockHandler(
        warehouseRepo,
        stockRepo,
        reservationRepo,
        lookup,
        uow,
        clock,
        currentTenant,
      ),
      new ReleaseReservationHandler(
        stockRepo,
        reservationRepo,
        uow,
        clock,
        currentTenant,
      ),
      new ConsumeReservationHandler(
        warehouseRepo,
        stockRepo,
        reservationRepo,
        uow,
        clock,
        currentTenant,
      ),
    );

    // 1. Henüz hiç stok yokken available = '0' dönmeli
    const emptyAvail = await facade.getAvailableQuantity(
      tenantId,
      wh.id,
      'prod-phone',
    );
    expect(emptyAvail.isSuccess).toBe(true);
    expect(emptyAvail.value).toEqual({ amount: '0', unit: null });

    // 2. 50 adet giriş sonrası available = '50'
    await receive.execute({
      warehouseId: wh.id,
      productId: 'prod-phone',
      quantity: '50',
      unit: 'ADET',
    });

    const afterReceive = await facade.getAvailableQuantity(
      tenantId,
      wh.id,
      'prod-phone',
    );
    expect(afterReceive.value).toEqual({ amount: '50', unit: 'ADET' });

    // 3. Facade üzerinden 12 ve 8 adet olmak üzere iki rezervasyon aç -> available = 30
    const r1 = await facade.reserveStock({
      tenantId,
      warehouseId: wh.id,
      productId: 'prod-phone',
      quantity: '12',
      unit: 'ADET',
      reference: { type: 'SALES_ORDER', id: 'SO-1' },
    });
    const r2 = await facade.reserveStock({
      tenantId,
      warehouseId: wh.id,
      productId: 'prod-phone',
      quantity: '8',
      unit: 'ADET',
      reference: { type: 'SALES_ORDER', id: 'SO-2' },
    });
    expect(r1.isSuccess && r2.isSuccess).toBe(true);

    expect(
      (await facade.getAvailableQuantity(tenantId, wh.id, 'prod-phone')).value
        .amount,
    ).toBe('30');

    // 4. SO-2 iptal edilip serbest bırakılınca available = 38 olmalı
    const rel = await facade.releaseReservation(r2.value.reservationId, tenantId);
    expect(rel.isSuccess).toBe(true);
    expect(
      (await facade.getAvailableQuantity(tenantId, wh.id, 'prod-phone')).value
        .amount,
    ).toBe('38');

    // 5. SO-1 sevk edilip tüketilince onHand = 38, reserved = 0, available = 38 olmalı
    const cons = await facade.consumeReservation({
      tenantId,
      reservationId: r1.value.reservationId,
    });
    expect(cons.isSuccess).toBe(true);
    expect(cons.value.onHandAfter).toBe('38');
    expect(cons.value.reservedAfter).toBe('0');
    expect(cons.value.availableAfter).toBe('38');
  });
});
