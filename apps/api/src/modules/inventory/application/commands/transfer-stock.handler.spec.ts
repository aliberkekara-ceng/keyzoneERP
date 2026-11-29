import { describe, it, expect, beforeEach } from 'vitest';
import { ReceiveStockHandler } from './receive-stock.handler.js';
import { TransferStockHandler } from './transfer-stock.handler.js';
import { InMemoryWarehouseRepository } from '../testing/in-memory-warehouse.repository.js';
import { InMemoryStockRepository } from '../testing/in-memory-stock.repository.js';
import { SyncUnitOfWork } from '../testing/sync-unit-of-work.js';
import { FixedClock } from '../testing/fixed-clock.js';
import { FakeCurrentTenant } from '../testing/fake-current-tenant.js';
import { ProductLookupStubAdapter } from '../../infrastructure/adapters/product-lookup.stub.adapter.js';
import { InventoryPermissions } from '../ports/current-tenant.port.js';
import { Warehouse } from '../../domain/entities/warehouse.entity.js';
import { StockBalance } from '../../domain/entities/stock-balance.entity.js';
import { StockMovementType } from '../../domain/entities/stock-movement-type.enum.js';
import { WarehouseCode } from '../../domain/value-objects/warehouse-code.vo.js';
import { StockTransferred } from '../../domain/events/stock-transferred.event.js';
import {
  InsufficientPermissionError,
  InsufficientStockError,
  SameWarehouseTransferError,
  UnitMismatchError,
  WarehouseInactiveError,
} from '../../domain/errors/index.js';

describe('TransferStockHandler (Unit)', () => {
  let warehouseRepo: InMemoryWarehouseRepository;
  let stockRepo: InMemoryStockRepository;
  let productLookup: ProductLookupStubAdapter;
  let unitOfWork: SyncUnitOfWork;
  let clock: FixedClock;
  let currentTenant: FakeCurrentTenant;
  let receiveHandler: ReceiveStockHandler;
  let transferHandler: TransferStockHandler;

  const tenantId = 'tenant-alpha';
  const userId = 'user-warehouse-clerk';
  const fixedNow = new Date('2026-11-29T12:00:00.000Z');
  let warehouseAId: string;
  let warehouseBId: string;

  beforeEach(async () => {
    warehouseRepo = new InMemoryWarehouseRepository();
    stockRepo = new InMemoryStockRepository();
    productLookup = new ProductLookupStubAdapter();
    unitOfWork = new SyncUnitOfWork();
    clock = new FixedClock(fixedNow);
    currentTenant = new FakeCurrentTenant(tenantId, userId, [
      InventoryPermissions.STOCK_RECEIVE,
      InventoryPermissions.STOCK_TRANSFER,
    ]);

    receiveHandler = new ReceiveStockHandler(
      warehouseRepo,
      stockRepo,
      productLookup,
      unitOfWork,
      clock,
      currentTenant,
    );

    transferHandler = new TransferStockHandler(
      warehouseRepo,
      stockRepo,
      productLookup,
      unitOfWork,
      clock,
      currentTenant,
      { maxRetries: 5, baseDelayMs: 0 },
    );

    const warehouseA = Warehouse.create({
      id: 'wh-aaa-source',
      tenantId,
      code: WarehouseCode.of('WH-A').value,
      name: 'Depo A',
      allowNegativeStock: false,
      createdAt: fixedNow,
    }).value;
    warehouseA.pullDomainEvents();
    await warehouseRepo.save(warehouseA);
    warehouseAId = warehouseA.id;

    const warehouseB = Warehouse.create({
      id: 'wh-zzz-target',
      tenantId,
      code: WarehouseCode.of('WH-B').value,
      name: 'Depo B',
      allowNegativeStock: false,
      createdAt: fixedNow,
    }).value;
    warehouseB.pullDomainEvents();
    await warehouseRepo.save(warehouseB);
    warehouseBId = warehouseB.id;
  });

  it('should create TRANSFER_OUT and TRANSFER_IN with identical reference, update both balances, and emit a single StockTransferred event', async () => {
    await receiveHandler.execute({
      warehouseId: warehouseAId,
      productId: 'prod-cable-01',
      quantity: '100',
      unit: 'M',
    });
    unitOfWork.clearEvents();

    const result = await transferHandler.execute({
      fromWarehouseId: warehouseAId,
      toWarehouseId: warehouseBId,
      productId: 'prod-cable-01',
      quantity: '35.25',
      unit: 'M',
      note: 'Şube takviyesi',
    });

    expect(result.isSuccess).toBe(true);
    expect(result.value.fromOnHandAfter).toBe('64.75');
    expect(result.value.toOnHandAfter).toBe('35.25');
    expect(result.value.outMovementId).not.toBe(result.value.inMovementId);

    // 1. İki hareket oluşmuş ve aynı reference ile bağlı olmalı
    const outMovement = await stockRepo.findMovementById(
      tenantId,
      result.value.outMovementId,
    );
    const inMovement = await stockRepo.findMovementById(
      tenantId,
      result.value.inMovementId,
    );

    expect(outMovement?.type).toBe(StockMovementType.TRANSFER_OUT);
    expect(inMovement?.type).toBe(StockMovementType.TRANSFER_IN);
    expect(outMovement?.reference).toBeDefined();
    expect(inMovement?.reference).toBeDefined();
    expect(outMovement!.reference!.equals(inMovement!.reference!)).toBe(true);
    expect(outMovement!.reference!.id).toBe(
      result.value.transferReference.id,
    );

    // 2. Her iki depoda da bakiye = hareketlerin işaretli toplamı olmalı
    const balA = await stockRepo.findBalance(
      tenantId,
      warehouseAId,
      'prod-cable-01',
    );
    const balB = await stockRepo.findBalance(
      tenantId,
      warehouseBId,
      'prod-cable-01',
    );
    expect(
      balA?.onHand.equals(
        stockRepo.calculateSignedMovementSum(
          tenantId,
          warehouseAId,
          'prod-cable-01',
        ),
      ),
    ).toBe(true);
    expect(
      balB?.onHand.equals(
        stockRepo.calculateSignedMovementSum(
          tenantId,
          warehouseBId,
          'prod-cable-01',
        ),
      ),
    ).toBe(true);

    // 3. Yalnızca TEK bir StockTransferred event'i üretilmeli
    const events = unitOfWork.getCollectedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(StockTransferred);
    const transferredEvent = events[0] as StockTransferred;
    expect(transferredEvent.aggregateId).toBe(
      result.value.transferReference.id,
    );
    expect(transferredEvent.fromWarehouseId).toBe(warehouseAId);
    expect(transferredEvent.toWarehouseId).toBe(warehouseBId);
    expect(transferredEvent.quantity).toEqual({ amount: '35.25', unit: 'M' });
  });

  it('should write zero movements and emit zero events when source warehouse has insufficient stock', async () => {
    await receiveHandler.execute({
      warehouseId: warehouseAId,
      productId: 'prod-cable-01',
      quantity: '10',
      unit: 'M',
    });
    unitOfWork.clearEvents();

    const result = await transferHandler.execute({
      fromWarehouseId: warehouseAId,
      toWarehouseId: warehouseBId,
      productId: 'prod-cable-01',
      quantity: '25',
      unit: 'M',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(InsufficientStockError);

    // Sadece ilk giriş hareketi var; transfer hareketlerinin hiçbiri yazılmadı
    expect(stockRepo.getAllMovements()).toHaveLength(1);
    const targetBalance = await stockRepo.findBalance(
      tenantId,
      warehouseBId,
      'prod-cable-01',
    );
    expect(targetBalance).toBeNull();
    expect(unitOfWork.getCollectedEvents()).toHaveLength(0);
  });

  it('should write zero movements if target warehouse has a unit mismatch', async () => {
    await receiveHandler.execute({
      warehouseId: warehouseAId,
      productId: 'prod-cable-01',
      quantity: '50',
      unit: 'M',
    });
    await receiveHandler.execute({
      warehouseId: warehouseBId,
      productId: 'prod-cable-01',
      quantity: '10',
      unit: 'KG',
    });
    unitOfWork.clearEvents();

    const result = await transferHandler.execute({
      fromWarehouseId: warehouseAId,
      toWarehouseId: warehouseBId,
      productId: 'prod-cable-01',
      quantity: '20',
      unit: 'M',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(UnitMismatchError);

    // Kaynak deponun bakiyesi 50 olarak korunmalı
    const balA = await stockRepo.findBalance(
      tenantId,
      warehouseAId,
      'prod-cable-01',
    );
    expect(balA?.onHand.toString()).toBe('50');
    expect(unitOfWork.getCollectedEvents()).toHaveLength(0);
  });

  it('should always save balances in deterministic warehouseId order (deadlock prevention) regardless of transfer direction', async () => {
    await receiveHandler.execute({
      warehouseId: warehouseAId,
      productId: 'prod-order',
      quantity: '50',
      unit: 'ADET',
    });
    await receiveHandler.execute({
      warehouseId: warehouseBId,
      productId: 'prod-order',
      quantity: '50',
      unit: 'ADET',
    });

    const savedOrderForward: string[] = [];
    const savedOrderReverse: string[] = [];
    const originalSave = stockRepo.saveBalance.bind(stockRepo);

    // 1. A (wh-aaa-source) -> B (wh-zzz-target) transferinde kayıt sırası
    stockRepo.saveBalance = async (b: StockBalance) => {
      savedOrderForward.push(b.warehouseId);
      return originalSave(b);
    };
    await transferHandler.execute({
      fromWarehouseId: warehouseAId,
      toWarehouseId: warehouseBId,
      productId: 'prod-order',
      quantity: '10',
      unit: 'ADET',
    });

    // 2. B (wh-zzz-target) -> A (wh-aaa-source) ters transferinde kayıt sırası
    stockRepo.saveBalance = async (b: StockBalance) => {
      savedOrderReverse.push(b.warehouseId);
      return originalSave(b);
    };
    await transferHandler.execute({
      fromWarehouseId: warehouseBId,
      toWarehouseId: warehouseAId,
      productId: 'prod-order',
      quantity: '10',
      unit: 'ADET',
    });

    // Her iki yönde de önce 'wh-aaa-source', sonra 'wh-zzz-target' güncellenmiş olmalı
    expect(savedOrderForward).toEqual(['wh-aaa-source', 'wh-zzz-target']);
    expect(savedOrderReverse).toEqual(['wh-aaa-source', 'wh-zzz-target']);
  });

  it('should reject transfer when source and destination warehouses are the same', async () => {
    const result = await transferHandler.execute({
      fromWarehouseId: warehouseAId,
      toWarehouseId: warehouseAId,
      productId: 'prod-cable-01',
      quantity: '10',
      unit: 'M',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(SameWarehouseTransferError);
  });

  it('should reject transfer when either source or destination warehouse is inactive', async () => {
    const target = await warehouseRepo.findById(tenantId, warehouseBId);
    target!.deactivate();
    await warehouseRepo.save(target!);

    const result = await transferHandler.execute({
      fromWarehouseId: warehouseAId,
      toWarehouseId: warehouseBId,
      productId: 'prod-cable-01',
      quantity: '10',
      unit: 'M',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(WarehouseInactiveError);
  });

  it('should return idempotent replay without double transfer when called twice with same idempotencyKey', async () => {
    await receiveHandler.execute({
      warehouseId: warehouseAId,
      productId: 'prod-idem-tr',
      quantity: '100',
      unit: 'ADET',
    });
    unitOfWork.clearEvents();

    const command = {
      fromWarehouseId: warehouseAId,
      toWarehouseId: warehouseBId,
      productId: 'prod-idem-tr',
      quantity: '30',
      unit: 'ADET',
      idempotencyKey: 'idem-transfer-001',
    };

    const first = await transferHandler.execute(command);
    const second = await transferHandler.execute(command);

    expect(first.isSuccess).toBe(true);
    expect(second.isSuccess).toBe(true);
    expect(first.value.idempotentReplay).toBe(false);
    expect(second.value.idempotentReplay).toBe(true);
    expect(second.value.fromOnHandAfter).toBe('70');
    expect(second.value.toOnHandAfter).toBe('30');
    expect(unitOfWork.getCollectedEvents()).toHaveLength(1);
  });

  it('should reject transfer when user lacks inventory.stock.transfer permission', async () => {
    currentTenant.setPermissions([InventoryPermissions.STOCK_READ]);

    const result = await transferHandler.execute({
      fromWarehouseId: warehouseAId,
      toWarehouseId: warehouseBId,
      productId: 'prod-cable-01',
      quantity: '10',
      unit: 'M',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(InsufficientPermissionError);
  });
});
