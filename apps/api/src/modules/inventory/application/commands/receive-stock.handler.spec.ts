import { describe, it, expect, beforeEach } from 'vitest';
import { ReceiveStockHandler } from './receive-stock.handler.js';
import { InMemoryWarehouseRepository } from '../testing/in-memory-warehouse.repository.js';
import { InMemoryStockRepository } from '../testing/in-memory-stock.repository.js';
import { SyncUnitOfWork } from '../testing/sync-unit-of-work.js';
import { FixedClock } from '../testing/fixed-clock.js';
import { FakeCurrentTenant } from '../testing/fake-current-tenant.js';
import { ProductLookupStubAdapter } from '../../infrastructure/adapters/product-lookup.stub.adapter.js';
import { InventoryPermissions } from '../ports/current-tenant.port.js';
import { Warehouse } from '../../domain/entities/warehouse.entity.js';
import { WarehouseCode } from '../../domain/value-objects/warehouse-code.vo.js';
import { StockReceived } from '../../domain/events/stock-received.event.js';
import {
  FutureMovementDateError,
  InsufficientPermissionError,
  ProductNotFoundError,
  UnitMismatchError,
  WarehouseInactiveError,
  WarehouseNotFoundError,
} from '../../domain/errors/index.js';

describe('ReceiveStockHandler (Unit)', () => {
  let warehouseRepo: InMemoryWarehouseRepository;
  let stockRepo: InMemoryStockRepository;
  let productLookup: ProductLookupStubAdapter;
  let unitOfWork: SyncUnitOfWork;
  let clock: FixedClock;
  let currentTenant: FakeCurrentTenant;
  let handler: ReceiveStockHandler;

  const tenantId = 'tenant-alpha';
  const userId = 'user-warehouse-clerk';
  const fixedNow = new Date('2026-11-17T10:00:00.000Z');
  let activeWarehouseId: string;

  beforeEach(async () => {
    warehouseRepo = new InMemoryWarehouseRepository();
    stockRepo = new InMemoryStockRepository();
    productLookup = new ProductLookupStubAdapter();
    unitOfWork = new SyncUnitOfWork();
    clock = new FixedClock(fixedNow);
    currentTenant = new FakeCurrentTenant(tenantId, userId, [
      InventoryPermissions.STOCK_RECEIVE,
    ]);

    handler = new ReceiveStockHandler(
      warehouseRepo,
      stockRepo,
      productLookup,
      unitOfWork,
      clock,
      currentTenant,
    );

    const warehouse = Warehouse.create({
      tenantId,
      code: WarehouseCode.of('WH-MAIN').value,
      name: 'Merkez Depo',
      createdAt: fixedNow,
    }).value;
    warehouse.pullDomainEvents();
    await warehouseRepo.save(warehouse);
    activeWarehouseId = warehouse.id;
  });

  it('should receive stock into active warehouse, update balance, and emit StockReceived event', async () => {
    const result = await handler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '100.5',
      unit: 'm',
      reference: { type: 'PURCHASE_ORDER', id: 'po-2026-001' },
      note: 'İlk parti kablo girişi',
    });

    expect(result.isSuccess).toBe(true);
    expect(result.value).toEqual({
      movementId: expect.any(String),
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '100.5',
      unit: 'M',
      onHandAfter: '100.5',
      availableAfter: '100.5',
      occurredAt: fixedNow,
      idempotentReplay: false,
    });

    // Bakiye = hareket toplamı doğrulaması
    const balance = await stockRepo.findBalance(
      tenantId,
      activeWarehouseId,
      'prod-cable-01',
    );
    const movementSum = stockRepo.calculateSignedMovementSum(
      tenantId,
      activeWarehouseId,
      'prod-cable-01',
    );
    expect(balance?.onHand.equals(movementSum)).toBe(true);
    expect(balance?.onHand.toString()).toBe('100.5');

    // Outbox event kontrolü
    const events = unitOfWork.getCollectedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(StockReceived);
    const event = events[0] as StockReceived;
    expect(event.aggregateId).toBe(result.value.movementId);
    expect(event.warehouseId).toBe(activeWarehouseId);
    expect(event.productId).toBe('prod-cable-01');
    expect(event.quantity).toEqual({ amount: '100.5', unit: 'M' });
    expect(event.reference).toEqual({
      type: 'PURCHASE_ORDER',
      id: 'po-2026-001',
    });
  });

  it('should maintain balance = sum of movements across multiple receipts', async () => {
    await handler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-bolt-01',
      quantity: '50',
      unit: 'ADET',
    });

    const second = await handler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-bolt-01',
      quantity: '25.75',
      unit: 'ADET',
    });

    expect(second.isSuccess).toBe(true);
    expect(second.value.onHandAfter).toBe('75.75');

    const balance = await stockRepo.findBalance(
      tenantId,
      activeWarehouseId,
      'prod-bolt-01',
    );
    const signedSum = stockRepo.calculateSignedMovementSum(
      tenantId,
      activeWarehouseId,
      'prod-bolt-01',
    );
    expect(balance?.onHand.equals(signedSum)).toBe(true);
    expect(stockRepo.getAllMovements()).toHaveLength(2);
  });

  it('should not create duplicate movement or emit second event when called twice with same idempotencyKey', async () => {
    const command = {
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '40',
      unit: 'ADET',
      idempotencyKey: 'idem-receipt-001',
    };

    const first = await handler.execute(command);
    const second = await handler.execute(command);

    expect(first.isSuccess).toBe(true);
    expect(second.isSuccess).toBe(true);
    expect(first.value.idempotentReplay).toBe(false);
    expect(second.value.idempotentReplay).toBe(true);
    expect(second.value.movementId).toBe(first.value.movementId);
    expect(second.value.onHandAfter).toBe('40');

    expect(stockRepo.getAllMovements()).toHaveLength(1);
    expect(unitOfWork.getCollectedEvents()).toHaveLength(1);
  });

  it('should reject receipt when warehouse is inactive', async () => {
    const warehouse = await warehouseRepo.findById(tenantId, activeWarehouseId);
    warehouse!.deactivate(fixedNow);
    await warehouseRepo.save(warehouse!);

    const result = await handler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '10',
      unit: 'ADET',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(WarehouseInactiveError);
    expect(stockRepo.getAllMovements()).toHaveLength(0);
    expect(unitOfWork.getCollectedEvents()).toHaveLength(0);
  });

  it('should reject receipt when warehouse does not exist', async () => {
    const result = await handler.execute({
      warehouseId: 'non-existent-warehouse',
      productId: 'prod-cable-01',
      quantity: '10',
      unit: 'ADET',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(WarehouseNotFoundError);
  });

  it('should reject receipt when product does not exist in ProductLookupPort', async () => {
    productLookup.disallowProduct(tenantId, 'invalid-prod-99');

    const result = await handler.execute({
      warehouseId: activeWarehouseId,
      productId: 'invalid-prod-99',
      quantity: '10',
      unit: 'ADET',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(ProductNotFoundError);
    expect(stockRepo.getAllMovements()).toHaveLength(0);
  });

  it('should reject receipt when unit mismatches existing balance unit', async () => {
    await handler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '10',
      unit: 'ADET',
    });

    const mismatchResult = await handler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '5',
      unit: 'KG',
    });

    expect(mismatchResult.isFailure).toBe(true);
    expect(mismatchResult.error).toBeInstanceOf(UnitMismatchError);
    expect(stockRepo.getAllMovements()).toHaveLength(1);
  });

  it('should reject receipt when user lacks inventory.stock.receive permission', async () => {
    currentTenant.setPermissions([InventoryPermissions.STOCK_READ]);

    const result = await handler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '10',
      unit: 'ADET',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(InsufficientPermissionError);
  });

  it('should require inventory.stock.backdate permission for past occurredAt and reject future occurredAt (Q4)', async () => {
    const pastDate = new Date('2026-11-16T10:00:00.000Z');
    const futureDate = new Date('2026-11-18T10:00:00.000Z');

    // 1. İleri tarih her zaman reddedilir
    const futureResult = await handler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '10',
      unit: 'ADET',
      occurredAt: futureDate,
    });
    expect(futureResult.isFailure).toBe(true);
    expect(futureResult.error).toBeInstanceOf(FutureMovementDateError);

    // 2. Geçmiş tarih, backdate izni yoksa reddedilir
    const unauthorizedBackdate = await handler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '10',
      unit: 'ADET',
      occurredAt: pastDate,
    });
    expect(unauthorizedBackdate.isFailure).toBe(true);
    expect(unauthorizedBackdate.error).toBeInstanceOf(
      InsufficientPermissionError,
    );

    // 3. Backdate izni verildiğinde geçmiş tarih kabul edilir
    currentTenant.setPermissions([
      InventoryPermissions.STOCK_RECEIVE,
      InventoryPermissions.STOCK_BACKDATE,
    ]);
    const authorizedBackdate = await handler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '10',
      unit: 'ADET',
      occurredAt: pastDate,
    });
    expect(authorizedBackdate.isSuccess).toBe(true);
    expect(authorizedBackdate.value.occurredAt.toISOString()).toBe(
      pastDate.toISOString(),
    );
  });
});
