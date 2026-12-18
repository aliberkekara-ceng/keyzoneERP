import { describe, it, expect, beforeEach } from 'vitest';
import { ReceiveStockHandler } from './receive-stock.handler.js';
import { IssueStockHandler } from './issue-stock.handler.js';
import { ReverseMovementHandler } from './reverse-movement.handler.js';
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
  MovementAlreadyReversedError,
  MovementNotFoundError,
} from '../../domain/errors/index.js';

describe('ReverseMovementHandler (Unit)', () => {
  let warehouseRepo: InMemoryWarehouseRepository;
  let stockRepo: InMemoryStockRepository;
  let productLookup: ProductLookupStubAdapter;
  let unitOfWork: SyncUnitOfWork;
  let clock: FixedClock;
  let currentTenant: FakeCurrentTenant;
  let receiveHandler: ReceiveStockHandler;
  let issueHandler: IssueStockHandler;
  let reverseHandler: ReverseMovementHandler;

  const tenantId = 'tenant-alpha';
  const userId = 'user-supervisor-01';
  const fixedNow = new Date('2026-11-29T18:00:00.000Z');
  let warehouseId: string;

  beforeEach(async () => {
    warehouseRepo = new InMemoryWarehouseRepository();
    stockRepo = new InMemoryStockRepository();
    productLookup = new ProductLookupStubAdapter();
    unitOfWork = new SyncUnitOfWork();
    clock = new FixedClock(fixedNow);
    currentTenant = new FakeCurrentTenant(tenantId, userId, [
      InventoryPermissions.STOCK_RECEIVE,
      InventoryPermissions.STOCK_ISSUE,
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

    issueHandler = new IssueStockHandler(
      warehouseRepo,
      stockRepo,
      productLookup,
      unitOfWork,
      clock,
      currentTenant,
      { maxRetries: 5, baseDelayMs: 0 },
    );

    reverseHandler = new ReverseMovementHandler(
      warehouseRepo,
      stockRepo,
      unitOfWork,
      clock,
      currentTenant,
      { maxRetries: 5, baseDelayMs: 0 },
    );

    const warehouse = Warehouse.create({
      tenantId,
      code: WarehouseCode.of('WH-REV').value,
      name: 'Merkez Depo',
      allowNegativeStock: false,
      createdAt: fixedNow,
    }).value;
    warehouse.pullDomainEvents();
    await warehouseRepo.save(warehouse);
    warehouseId = warehouse.id;
  });

  it('should reverse a RECEIPT movement with an ADJUSTMENT_OUT movement, restore balance to 0, and fill audit fields', async () => {
    const receipt = await receiveHandler.execute({
      warehouseId,
      productId: 'prod-rev-01',
      quantity: '40',
      unit: 'ADET',
    });
    expect(receipt.isSuccess).toBe(true);
    unitOfWork.clearEvents();

    const reversal = await reverseHandler.execute({
      movementId: receipt.value.movementId,
      reason: 'Hatalı irsaliye girişi iptali',
    });

    expect(reversal.isSuccess).toBe(true);
    expect(reversal.value.reversedMovementId).toBe(receipt.value.movementId);
    expect(reversal.value.reversalType).toBe(StockMovementType.ADJUSTMENT_OUT);
    expect(reversal.value.direction).toBe('OUT');
    expect(reversal.value.onHandAfter).toBe('0');
    expect(reversal.value.createdBy).toBe(userId);
    expect(reversal.value.reason).toBe('Hatalı irsaliye girişi iptali');

    // Orijinal hareket silinmedi, yanında ters hareket oluştu (toplam 2 hareket)
    expect(stockRepo.getAllMovements()).toHaveLength(2);
    const revMovement = await stockRepo.findMovementById(
      tenantId,
      reversal.value.reversalMovementId,
    );
    expect(revMovement?.reversesMovementId).toBe(receipt.value.movementId);
    expect(revMovement?.createdBy).toBe(userId);
    expect(revMovement?.note).toBe('Hatalı irsaliye girişi iptali');

    // Bakiye = hareketlerin işaretli toplamı (+40 - 40 = 0)
    const balance = await stockRepo.findBalance(
      tenantId,
      warehouseId,
      'prod-rev-01',
    );
    expect(
      balance?.onHand.equals(
        stockRepo.calculateSignedMovementSum(
          tenantId,
          warehouseId,
          'prod-rev-01',
        ),
      ),
    ).toBe(true);

    const events = unitOfWork.getCollectedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toBeInstanceOf(StockAdjusted);
  });

  it('should reverse an ISSUE movement with an ADJUSTMENT_IN movement and restore balance to previous value', async () => {
    await receiveHandler.execute({
      warehouseId,
      productId: 'prod-rev-02',
      quantity: '100',
      unit: 'ADET',
    });
    const issue = await issueHandler.execute({
      warehouseId,
      productId: 'prod-rev-02',
      quantity: '30',
      unit: 'ADET',
    });
    expect(issue.value.onHandAfter).toBe('70');
    unitOfWork.clearEvents();

    const reversal = await reverseHandler.execute({
      movementId: issue.value.movementId,
      reason: 'Yanlış üründen çıkış yapılmış',
    });

    expect(reversal.isSuccess).toBe(true);
    expect(reversal.value.reversalType).toBe(StockMovementType.ADJUSTMENT_IN);
    expect(reversal.value.direction).toBe('IN');
    expect(reversal.value.onHandAfter).toBe('100');
  });

  it('should reject reversing the same movement a second time with MovementAlreadyReversedError', async () => {
    const receipt = await receiveHandler.execute({
      warehouseId,
      productId: 'prod-rev-double',
      quantity: '25',
      unit: 'ADET',
    });

    const firstReversal = await reverseHandler.execute({
      movementId: receipt.value.movementId,
      reason: 'İlk iptal',
    });
    expect(firstReversal.isSuccess).toBe(true);

    const secondReversal = await reverseHandler.execute({
      movementId: receipt.value.movementId,
      reason: 'İkinci kez iptal denemesi',
    });
    expect(secondReversal.isFailure).toBe(true);
    expect(secondReversal.error).toBeInstanceOf(MovementAlreadyReversedError);
    expect(stockRepo.getAllMovements()).toHaveLength(2);
  });

  it('should reject reversing a RECEIPT if stock was already issued and allowNegativeStock is false', async () => {
    const receipt = await receiveHandler.execute({
      warehouseId,
      productId: 'prod-rev-neg',
      quantity: '50',
      unit: 'ADET',
    });
    await issueHandler.execute({
      warehouseId,
      productId: 'prod-rev-neg',
      quantity: '40',
      unit: 'ADET',
    });
    // Eldeki 10 kaldı; 50'lik girişi ters çevirmek bakiyeyi -40'a düşüreceği için reddedilmeli
    const reversal = await reverseHandler.execute({
      movementId: receipt.value.movementId,
      reason: 'Giriş iptali denemesi',
    });

    expect(reversal.isFailure).toBe(true);
    expect(reversal.error).toBeInstanceOf(InsufficientStockError);
  });

  it('should enforce non-empty reason, movement existence, and inventory.stock.adjust permission', async () => {
    const receipt = await receiveHandler.execute({
      warehouseId,
      productId: 'prod-rev-rules',
      quantity: '10',
      unit: 'ADET',
    });

    // 1. Boş gerekçe reddedilir
    const emptyReason = await reverseHandler.execute({
      movementId: receipt.value.movementId,
      reason: '  ',
    });
    expect(emptyReason.isFailure).toBe(true);
    expect(emptyReason.error).toBeInstanceOf(AdjustmentReasonRequiredError);

    // 2. Olmayan hareket ID'si reddedilir
    const notFound = await reverseHandler.execute({
      movementId: 'non-existent-movement',
      reason: 'Geçerli gerekçe',
    });
    expect(notFound.isFailure).toBe(true);
    expect(notFound.error).toBeInstanceOf(MovementNotFoundError);

    // 3. İzin yoksa reddedilir
    currentTenant.setPermissions([InventoryPermissions.STOCK_RECEIVE]);
    const unauthorized = await reverseHandler.execute({
      movementId: receipt.value.movementId,
      reason: 'Geçerli gerekçe',
    });
    expect(unauthorized.isFailure).toBe(true);
    expect(unauthorized.error).toBeInstanceOf(InsufficientPermissionError);
  });
});
