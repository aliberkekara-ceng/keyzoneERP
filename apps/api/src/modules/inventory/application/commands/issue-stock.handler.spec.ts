import { describe, it, expect, beforeEach } from 'vitest';
import { Decimal } from 'decimal.js';
import { ReceiveStockHandler } from './receive-stock.handler.js';
import { IssueStockHandler } from './issue-stock.handler.js';
import { InMemoryWarehouseRepository } from '../testing/in-memory-warehouse.repository.js';
import { InMemoryStockRepository } from '../testing/in-memory-stock.repository.js';
import { SyncUnitOfWork } from '../testing/sync-unit-of-work.js';
import { FixedClock } from '../testing/fixed-clock.js';
import { FakeCurrentTenant } from '../testing/fake-current-tenant.js';
import { ProductLookupStubAdapter } from '../../infrastructure/adapters/product-lookup.stub.adapter.js';
import { InventoryPermissions } from '../ports/current-tenant.port.js';
import { Warehouse } from '../../domain/entities/warehouse.entity.js';
import { StockBalance } from '../../domain/entities/stock-balance.entity.js';
import { WarehouseCode } from '../../domain/value-objects/warehouse-code.vo.js';
import { Quantity } from '../../domain/value-objects/quantity.vo.js';
import { StockPolicy } from '../../domain/services/stock-policy.service.js';
import { StockIssued } from '../../domain/events/stock-issued.event.js';
import {
  FutureMovementDateError,
  InsufficientAvailableStockError,
  InsufficientPermissionError,
  InsufficientStockError,
  OptimisticLockError,
  WarehouseInactiveError,
} from '../../domain/errors/index.js';

describe('IssueStockHandler (Unit)', () => {
  let warehouseRepo: InMemoryWarehouseRepository;
  let stockRepo: InMemoryStockRepository;
  let productLookup: ProductLookupStubAdapter;
  let unitOfWork: SyncUnitOfWork;
  let clock: FixedClock;
  let currentTenant: FakeCurrentTenant;
  let receiveHandler: ReceiveStockHandler;
  let issueHandler: IssueStockHandler;

  const tenantId = 'tenant-alpha';
  const userId = 'user-warehouse-clerk';
  const fixedNow = new Date('2026-11-23T12:00:00.000Z');
  let activeWarehouseId: string;

  beforeEach(async () => {
    warehouseRepo = new InMemoryWarehouseRepository();
    stockRepo = new InMemoryStockRepository();
    productLookup = new ProductLookupStubAdapter();
    unitOfWork = new SyncUnitOfWork();
    clock = new FixedClock(fixedNow);
    currentTenant = new FakeCurrentTenant(tenantId, userId, [
      InventoryPermissions.STOCK_RECEIVE,
      InventoryPermissions.STOCK_ISSUE,
    ]);

    receiveHandler = new ReceiveStockHandler(
      warehouseRepo,
      stockRepo,
      productLookup,
      unitOfWork,
      clock,
      currentTenant,
    );

    issueHandler = new IssueStockHandler(
      warehouseRepo,
      stockRepo,
      productLookup,
      unitOfWork,
      clock,
      currentTenant,
      { maxRetries: 5, baseDelayMs: 0 },
    );

    const warehouse = Warehouse.create({
      tenantId,
      code: WarehouseCode.of('WH-MAIN').value,
      name: 'Merkez Depo',
      allowNegativeStock: false,
      createdAt: fixedNow,
    }).value;
    warehouse.pullDomainEvents();
    await warehouseRepo.save(warehouse);
    activeWarehouseId = warehouse.id;
  });

  it('should issue stock when balance is sufficient, update balance, and emit StockIssued event', async () => {
    await receiveHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '100',
      unit: 'ADET',
    });
    unitOfWork.clearEvents();

    const result = await issueHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '35.5',
      unit: 'ADET',
      reference: { type: 'SALES_ORDER', id: 'so-2026-101' },
      note: 'Sipariş sevkiyatı',
    });

    expect(result.isSuccess).toBe(true);
    expect(result.value).toEqual({
      movementId: expect.any(String),
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '35.5',
      unit: 'ADET',
      onHandAfter: '64.5',
      availableAfter: '64.5',
      occurredAt: fixedNow,
      idempotentReplay: false,
    });

    const balance = await stockRepo.findBalance(
      tenantId,
      activeWarehouseId,
      'prod-cable-01',
    );
    const signedSum = stockRepo.calculateSignedMovementSum(
      tenantId,
      activeWarehouseId,
      'prod-cable-01',
    );
    expect(balance?.onHand.equals(signedSum)).toBe(true);
    expect(balance?.onHand.toString()).toBe('64.5');

    const events = unitOfWork.getCollectedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(StockIssued);
    const issuedEvent = events[0] as StockIssued;
    expect(issuedEvent.aggregateId).toBe(result.value.movementId);
    expect(issuedEvent.quantity).toEqual({ amount: '35.5', unit: 'ADET' });
  });

  it('should reject issue when stock is insufficient and allowNegativeStock is false', async () => {
    await receiveHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '10',
      unit: 'ADET',
    });
    unitOfWork.clearEvents();

    const result = await issueHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '15',
      unit: 'ADET',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(InsufficientStockError);
    expect(stockRepo.getAllMovements()).toHaveLength(1);
    expect(unitOfWork.getCollectedEvents()).toHaveLength(0);
  });

  it('should allow issue into negative balance when warehouse allowNegativeStock is true', async () => {
    const negWarehouse = Warehouse.create({
      tenantId,
      code: WarehouseCode.of('WH-FLEX').value,
      name: 'Esnek Depo',
      allowNegativeStock: true,
      createdAt: fixedNow,
    }).value;
    negWarehouse.pullDomainEvents();
    await warehouseRepo.save(negWarehouse);

    const result = await issueHandler.execute({
      warehouseId: negWarehouse.id,
      productId: 'prod-cable-01',
      quantity: '20',
      unit: 'ADET',
    });

    expect(result.isSuccess).toBe(true);
    expect(result.value.onHandAfter).toBe('-20');
    expect(result.value.availableAfter).toBe('0');
  });

  it('should reject issue when requested quantity exceeds available (onHand - reserved) stock', async () => {
    const balance = StockBalance.create({
      tenantId,
      warehouseId: activeWarehouseId,
      productId: 'prod-reserved-01',
      unit: 'ADET',
      initialOnHand: new Decimal(20),
    }).value;
    balance.reserve(Quantity.of(15, 'ADET').value, new StockPolicy());
    await stockRepo.saveBalance(balance);

    // Eldeki 20, Rezerve 15 -> Kullanılabilir 5. 10 adet çıkış reddedilmeli.
    const result = await issueHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-reserved-01',
      quantity: '10',
      unit: 'ADET',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(InsufficientAvailableStockError);
  });

  it('should retry on OptimisticLockError, re-read updated balance, and succeed if stock is still enough (ADR-0010)', async () => {
    await receiveHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-retry-ok',
      quantity: '30',
      unit: 'ADET',
    });
    unitOfWork.clearEvents();

    // İlk 2 denemede başka bir paralel işlemin bakiyeyi 5'er adet düşürdüğünü simüle et (30 -> 25 -> 20)
    stockRepo.simulateOptimisticLockConflicts(2, async () => {
      const current = await stockRepo.findBalance(
        tenantId,
        activeWarehouseId,
        'prod-retry-ok',
      );
      await stockRepo.saveBalance(
        StockBalance.reconstitute({
          tenantId,
          warehouseId: activeWarehouseId,
          productId: 'prod-retry-ok',
          unit: 'ADET',
          onHand: current!.onHand.minus(5),
          reserved: current!.reserved,
          version: current!.version,
        }),
      );
    });

    const result = await issueHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-retry-ok',
      quantity: '10',
      unit: 'ADET',
    });

    // 3. denemede güncel bakiye 20 okunur, 10 düşülür -> 10 kalır
    expect(result.isSuccess).toBe(true);
    expect(result.value.onHandAfter).toBe('10');
    expect(unitOfWork.getCollectedEvents()).toHaveLength(1);
  });

  it('should retry on OptimisticLockError and fail with InsufficientStockError if concurrent request depleted stock', async () => {
    await receiveHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-retry-depleted',
      quantity: '10',
      unit: 'ADET',
    });
    unitOfWork.clearEvents();

    // İlk denemede başka bir paralel işlemin kalan 10 adedin tamamını tükettiğini simüle et
    stockRepo.simulateOptimisticLockConflicts(1, async () => {
      const current = await stockRepo.findBalance(
        tenantId,
        activeWarehouseId,
        'prod-retry-depleted',
      );
      await stockRepo.saveBalance(
        StockBalance.reconstitute({
          tenantId,
          warehouseId: activeWarehouseId,
          productId: 'prod-retry-depleted',
          unit: 'ADET',
          onHand: new Decimal(0),
          reserved: current!.reserved,
          version: current!.version,
        }),
      );
    });

    const result = await issueHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-retry-depleted',
      quantity: '10',
      unit: 'ADET',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(InsufficientStockError);
    expect(unitOfWork.getCollectedEvents()).toHaveLength(0);
  });

  it('should fail with OptimisticLockError when conflicts exceed maxRetries', async () => {
    await receiveHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-max-retry',
      quantity: '50',
      unit: 'ADET',
    });

    // maxRetries = 5 iken 10 kez üst üste çakışma simüle et
    stockRepo.simulateOptimisticLockConflicts(10);

    const result = await issueHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-max-retry',
      quantity: '5',
      unit: 'ADET',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(OptimisticLockError);
  });

  it('should return idempotent replay without double deduction when called twice with same idempotencyKey', async () => {
    await receiveHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-idem-issue',
      quantity: '50',
      unit: 'ADET',
    });
    unitOfWork.clearEvents();

    const command = {
      warehouseId: activeWarehouseId,
      productId: 'prod-idem-issue',
      quantity: '20',
      unit: 'ADET',
      idempotencyKey: 'idem-issue-001',
    };

    const first = await issueHandler.execute(command);
    const second = await issueHandler.execute(command);

    expect(first.isSuccess).toBe(true);
    expect(second.isSuccess).toBe(true);
    expect(first.value.idempotentReplay).toBe(false);
    expect(second.value.idempotentReplay).toBe(true);
    expect(second.value.onHandAfter).toBe('30');
    expect(unitOfWork.getCollectedEvents()).toHaveLength(1);
  });

  it('should enforce permission, active warehouse, and Q4 date rules', async () => {
    // 1. Yetkisiz kullanıcı
    currentTenant.setPermissions([InventoryPermissions.STOCK_READ]);
    const noPerm = await issueHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '1',
      unit: 'ADET',
    });
    expect(noPerm.isFailure).toBe(true);
    expect(noPerm.error).toBeInstanceOf(InsufficientPermissionError);

    // 2. İleri tarih
    currentTenant.setPermissions([InventoryPermissions.STOCK_ISSUE]);
    const future = await issueHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '1',
      unit: 'ADET',
      occurredAt: new Date('2026-11-24T12:00:00.000Z'),
    });
    expect(future.isFailure).toBe(true);
    expect(future.error).toBeInstanceOf(FutureMovementDateError);

    // 3. Pasif depo
    const warehouse = await warehouseRepo.findById(tenantId, activeWarehouseId);
    warehouse!.deactivate();
    await warehouseRepo.save(warehouse!);
    const inactive = await issueHandler.execute({
      warehouseId: activeWarehouseId,
      productId: 'prod-cable-01',
      quantity: '1',
      unit: 'ADET',
    });
    expect(inactive.isFailure).toBe(true);
    expect(inactive.error).toBeInstanceOf(WarehouseInactiveError);
  });
});
