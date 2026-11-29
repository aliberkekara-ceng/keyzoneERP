import { describe, it, expect, beforeEach } from 'vitest';
import { ReceiveStockHandler } from './receive-stock.handler.js';
import { AdjustStockHandler } from './adjust-stock.handler.js';
import { InMemoryWarehouseRepository } from '../testing/in-memory-warehouse.repository.js';
import { InMemoryStockRepository } from '../testing/in-memory-stock.repository.js';
import { SyncUnitOfWork } from '../testing/sync-unit-of-work.js';
import { FixedClock } from '../testing/fixed-clock.js';
import { FakeCurrentTenant } from '../testing/fake-current-tenant.js';
import { ProductLookupStubAdapter } from '../../infrastructure/adapters/product-lookup.stub.adapter.js';
import { InventoryPermissions } from '../ports/current-tenant.port.js';
import { Warehouse } from '../../domain/entities/warehouse.entity.js';
import { StockMovementType } from '../../domain/entities/stock-movement-type.enum.js';
import { WarehouseCode } from '../../domain/value-objects/warehouse-code.vo.js';
import { StockAdjusted } from '../../domain/events/stock-adjusted.event.js';
import {
  AdjustmentReasonRequiredError,
  InsufficientPermissionError,
  InsufficientStockError,
} from '../../domain/errors/index.js';

describe('AdjustStockHandler (Unit)', () => {
  let warehouseRepo: InMemoryWarehouseRepository;
  let stockRepo: InMemoryStockRepository;
  let productLookup: ProductLookupStubAdapter;
  let unitOfWork: SyncUnitOfWork;
  let clock: FixedClock;
  let currentTenant: FakeCurrentTenant;
  let receiveHandler: ReceiveStockHandler;
  let adjustHandler: AdjustStockHandler;

  const tenantId = 'tenant-alpha';
  const userId = 'user-auditor-01';
  const fixedNow = new Date('2026-11-29T16:00:00.000Z');
  let warehouseId: string;

  beforeEach(async () => {
    warehouseRepo = new InMemoryWarehouseRepository();
    stockRepo = new InMemoryStockRepository();
    productLookup = new ProductLookupStubAdapter();
    unitOfWork = new SyncUnitOfWork();
    clock = new FixedClock(fixedNow);
    currentTenant = new FakeCurrentTenant(tenantId, userId, [
      InventoryPermissions.STOCK_RECEIVE,
      InventoryPermissions.STOCK_ADJUST,
    ]);

    receiveHandler = new ReceiveStockHandler(
      warehouseRepo,
      stockRepo,
      productLookup,
      unitOfWork,
      clock,
      currentTenant,
    );

    adjustHandler = new AdjustStockHandler(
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
      code: WarehouseCode.of('WH-COUNT').value,
      name: 'Sayım Deposu',
      allowNegativeStock: false,
      createdAt: fixedNow,
    }).value;
    warehouse.pullDomainEvents();
    await warehouseRepo.save(warehouse);
    warehouseId = warehouse.id;
  });

  it('should increase stock on ADJUSTMENT_IN, populate createdBy and note, and emit StockAdjusted event', async () => {
    const result = await adjustHandler.execute({
      warehouseId,
      productId: 'prod-count-01',
      direction: 'IN',
      quantity: '12.5',
      unit: 'KG',
      reason: 'Yıl sonu fiziksel sayım fazlası',
    });

    expect(result.isSuccess).toBe(true);
    expect(result.value.direction).toBe('IN');
    expect(result.value.onHandAfter).toBe('12.5');
    expect(result.value.reason).toBe('Yıl sonu fiziksel sayım fazlası');
    expect(result.value.createdBy).toBe(userId);

    const savedMovement = await stockRepo.findMovementById(
      tenantId,
      result.value.movementId,
    );
    expect(savedMovement?.type).toBe(StockMovementType.ADJUSTMENT_IN);
    expect(savedMovement?.createdBy).toBe(userId);
    expect(savedMovement?.note).toBe('Yıl sonu fiziksel sayım fazlası');

    const events = unitOfWork.getCollectedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(StockAdjusted);
    const adjustedEvent = events[0] as StockAdjusted;
    expect(adjustedEvent.direction).toBe('IN');
    expect(adjustedEvent.reason).toBe('Yıl sonu fiziksel sayım fazlası');
    expect(adjustedEvent.quantity).toEqual({ amount: '12.5', unit: 'KG' });
  });

  it('should decrease stock on ADJUSTMENT_OUT and maintain balance = sum of movements', async () => {
    await receiveHandler.execute({
      warehouseId,
      productId: 'prod-count-02',
      quantity: '50',
      unit: 'ADET',
    });
    unitOfWork.clearEvents();

    const result = await adjustHandler.execute({
      warehouseId,
      productId: 'prod-count-02',
      direction: 'OUT',
      quantity: '7',
      unit: 'ADET',
      reason: 'Depo içi kırılma / hasar tutanağı #42',
    });

    expect(result.isSuccess).toBe(true);
    expect(result.value.direction).toBe('OUT');
    expect(result.value.onHandAfter).toBe('43');

    const savedMovement = await stockRepo.findMovementById(
      tenantId,
      result.value.movementId,
    );
    expect(savedMovement?.type).toBe(StockMovementType.ADJUSTMENT_OUT);
    expect(savedMovement?.createdBy).toBe(userId);
    expect(savedMovement?.note).toBe('Depo içi kırılma / hasar tutanağı #42');

    const balance = await stockRepo.findBalance(
      tenantId,
      warehouseId,
      'prod-count-02',
    );
    expect(
      balance?.onHand.equals(
        stockRepo.calculateSignedMovementSum(
          tenantId,
          warehouseId,
          'prod-count-02',
        ),
      ),
    ).toBe(true);
  });

  it('should reject ADJUSTMENT_OUT when stock is insufficient and allowNegativeStock is false', async () => {
    await receiveHandler.execute({
      warehouseId,
      productId: 'prod-count-03',
      quantity: '5',
      unit: 'ADET',
    });
    unitOfWork.clearEvents();

    const result = await adjustHandler.execute({
      warehouseId,
      productId: 'prod-count-03',
      direction: 'OUT',
      quantity: '10',
      unit: 'ADET',
      reason: 'Sayım eksiği',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(InsufficientStockError);
    expect(unitOfWork.getCollectedEvents()).toHaveLength(0);
  });

  it('should reject adjustment when reason is empty or whitespace', async () => {
    const result = await adjustHandler.execute({
      warehouseId,
      productId: 'prod-count-01',
      direction: 'IN',
      quantity: '10',
      unit: 'ADET',
      reason: '   ',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(AdjustmentReasonRequiredError);
    expect(stockRepo.getAllMovements()).toHaveLength(0);
  });

  it('should reject adjustment when user lacks inventory.stock.adjust permission', async () => {
    currentTenant.setPermissions([
      InventoryPermissions.STOCK_RECEIVE,
      InventoryPermissions.STOCK_ISSUE,
    ]);

    const result = await adjustHandler.execute({
      warehouseId,
      productId: 'prod-count-01',
      direction: 'IN',
      quantity: '10',
      unit: 'ADET',
      reason: 'Sayım fazlası',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(InsufficientPermissionError);
  });

  it('should return idempotent replay without double adjustment when called twice with same idempotencyKey', async () => {
    const command = {
      warehouseId,
      productId: 'prod-idem-adj',
      direction: 'IN' as const,
      quantity: '15',
      unit: 'ADET',
      reason: 'Açılış sayımı',
      idempotencyKey: 'idem-adj-001',
    };

    const first = await adjustHandler.execute(command);
    const second = await adjustHandler.execute(command);

    expect(first.isSuccess).toBe(true);
    expect(second.isSuccess).toBe(true);
    expect(first.value.idempotentReplay).toBe(false);
    expect(second.value.idempotentReplay).toBe(true);
    expect(second.value.onHandAfter).toBe('15');
    expect(stockRepo.getAllMovements()).toHaveLength(1);
    expect(unitOfWork.getCollectedEvents()).toHaveLength(1);
  });
});
