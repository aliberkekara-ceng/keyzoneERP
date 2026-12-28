import { describe, it, expect, beforeEach } from 'vitest';
import { ReceiveStockHandler } from './receive-stock.handler.js';
import { IssueStockHandler } from './issue-stock.handler.js';
import { ReserveStockHandler } from './reserve-stock.handler.js';
import { ReleaseReservationHandler } from './release-reservation.handler.js';
import { ConsumeReservationHandler } from './consume-reservation.handler.js';
import { InMemoryWarehouseRepository } from '../testing/in-memory-warehouse.repository.js';
import { InMemoryStockRepository } from '../testing/in-memory-stock.repository.js';
import { InMemoryReservationRepository } from '../testing/in-memory-reservation.repository.js';
import { SyncUnitOfWork } from '../testing/sync-unit-of-work.js';
import { FixedClock } from '../testing/fixed-clock.js';
import { FakeCurrentTenant } from '../testing/fake-current-tenant.js';
import { ProductLookupStubAdapter } from '../../infrastructure/adapters/product-lookup.stub.adapter.js';
import { InventoryPermissions } from '../ports/current-tenant.port.js';
import { Warehouse } from '../../domain/entities/warehouse.entity.js';
import { ReservationStatus } from '../../domain/entities/reservation-status.enum.js';
import { WarehouseCode } from '../../domain/value-objects/warehouse-code.vo.js';
import {
  StockIssued,
  StockReservationConsumed,
  StockReservationReleased,
  StockReserved,
} from '../../domain/events/index.js';
import {
  InsufficientAvailableStockError,
  InvalidReservationStatusTransitionError,
  ReservationExpiredError,
} from '../../domain/errors/index.js';

describe('Reservation Flows — ReserveStock, ReleaseReservation, ConsumeReservation (Step 15.1)', () => {
  let warehouseRepo: InMemoryWarehouseRepository;
  let stockRepo: InMemoryStockRepository;
  let reservationRepo: InMemoryReservationRepository;
  let productLookup: ProductLookupStubAdapter;
  let unitOfWork: SyncUnitOfWork;
  let clock: FixedClock;
  let currentTenant: FakeCurrentTenant;

  let receiveHandler: ReceiveStockHandler;
  let issueHandler: IssueStockHandler;
  let reserveHandler: ReserveStockHandler;
  let releaseHandler: ReleaseReservationHandler;
  let consumeHandler: ConsumeReservationHandler;

  const tenantId = 'tenant-alpha';
  const userId = 'user-sales-01';
  const fixedNow = new Date('2026-12-28T10:00:00.000Z');
  let warehouseId: string;

  beforeEach(async () => {
    warehouseRepo = new InMemoryWarehouseRepository();
    stockRepo = new InMemoryStockRepository();
    reservationRepo = new InMemoryReservationRepository();
    productLookup = new ProductLookupStubAdapter();
    unitOfWork = new SyncUnitOfWork();
    clock = new FixedClock(fixedNow);
    currentTenant = new FakeCurrentTenant(tenantId, userId, [
      InventoryPermissions.STOCK_RECEIVE,
      InventoryPermissions.STOCK_ISSUE,
      InventoryPermissions.STOCK_RESERVE,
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
      { maxRetries: 10, baseDelayMs: 0 },
    );
    reserveHandler = new ReserveStockHandler(
      warehouseRepo,
      stockRepo,
      reservationRepo,
      productLookup,
      unitOfWork,
      clock,
      currentTenant,
      { maxRetries: 30, baseDelayMs: 0 },
    );
    releaseHandler = new ReleaseReservationHandler(
      stockRepo,
      reservationRepo,
      unitOfWork,
      clock,
      currentTenant,
      { maxRetries: 10, baseDelayMs: 0 },
    );
    consumeHandler = new ConsumeReservationHandler(
      warehouseRepo,
      stockRepo,
      reservationRepo,
      unitOfWork,
      clock,
      currentTenant,
      { maxRetries: 10, baseDelayMs: 0 },
    );

    const wh = Warehouse.create({
      tenantId,
      code: WarehouseCode.of('WH-SALES').value,
      name: 'Satış Deposu',
      allowNegativeStock: false,
      createdAt: fixedNow,
    }).value;
    wh.pullDomainEvents();
    await warehouseRepo.save(wh);
    warehouseId = wh.id;
  });

  it('should reserve available stock, reject reservations exceeding available (onHand - reserved), and restore available on release', async () => {
    await receiveHandler.execute({
      warehouseId,
      productId: 'prod-laptop',
      quantity: '10',
      unit: 'ADET',
    });
    unitOfWork.clearEvents();

    // 1. 7 adet rezerve et -> onHand=10, reserved=7, available=3
    const res1 = await reserveHandler.execute({
      warehouseId,
      productId: 'prod-laptop',
      quantity: '7',
      unit: 'ADET',
      reference: { type: 'SALES_ORDER', id: 'SO-1001' },
    });
    expect(res1.isSuccess).toBe(true);
    expect(res1.value.reservedAfter).toBe('7');
    expect(res1.value.availableAfter).toBe('3');
    expect(unitOfWork.getCollectedEvents()[0]).toBeInstanceOf(StockReserved);

    // 2. Kalan kullanılabilir miktar 3 iken 4 adet rezervasyon reddedilmeli
    const overReserve = await reserveHandler.execute({
      warehouseId,
      productId: 'prod-laptop',
      quantity: '4',
      unit: 'ADET',
      reference: { type: 'SALES_ORDER', id: 'SO-1002' },
    });
    expect(overReserve.isFailure).toBe(true);
    expect(overReserve.error).toBeInstanceOf(InsufficientAvailableStockError);

    // 3. Rezerve edilmiş stoku aşan doğrudan çıkış (IssueStock: 5 > 3) da reddedilmeli
    const overIssue = await issueHandler.execute({
      warehouseId,
      productId: 'prod-laptop',
      quantity: '5',
      unit: 'ADET',
    });
    expect(overIssue.isFailure).toBe(true);
    expect(overIssue.error).toBeInstanceOf(InsufficientAvailableStockError);

    // 4. Rezervasyon serbest bırakılınca (ReleaseReservation) available tekrar 10 olmalı
    unitOfWork.clearEvents();
    const released = await releaseHandler.execute({
      reservationId: res1.value.reservationId,
    });
    expect(released.isSuccess).toBe(true);
    expect(released.value.reservedAfter).toBe('0');
    expect(released.value.availableAfter).toBe('10');
    expect(unitOfWork.getCollectedEvents()[0]).toBeInstanceOf(
      StockReservationReleased,
    );

    // Aynı rezervasyon ikinci kez serbest bırakılamaz
    const doubleRelease = await releaseHandler.execute({
      reservationId: res1.value.reservationId,
    });
    expect(doubleRelease.isFailure).toBe(true);
    expect(doubleRelease.error).toBeInstanceOf(
      InvalidReservationStatusTransitionError,
    );
  });

  it('should consume reservation atomically with an ISSUE movement and keep balance = sum of movements', async () => {
    await receiveHandler.execute({
      warehouseId,
      productId: 'prod-monitor',
      quantity: '20',
      unit: 'ADET',
    });

    const reserved = await reserveHandler.execute({
      warehouseId,
      productId: 'prod-monitor',
      quantity: '15',
      unit: 'ADET',
      reference: { type: 'SALES_ORDER', id: 'SO-2001' },
      expiresAt: new Date('2026-12-28T12:00:00.000Z'),
    });
    expect(reserved.isSuccess).toBe(true);
    unitOfWork.clearEvents();

    // Tüketim: reserved 15 -> 0, onHand 20 -> 5, available 5 -> 5
    const consumed = await consumeHandler.execute({
      reservationId: reserved.value.reservationId,
      note: 'Sipariş sevk edildi',
    });

    expect(consumed.isSuccess).toBe(true);
    expect(consumed.value).toMatchObject({
      reservationId: reserved.value.reservationId,
      warehouseId,
      productId: 'prod-monitor',
      quantity: '15',
      unit: 'ADET',
      onHandAfter: '5',
      reservedAfter: '0',
      availableAfter: '5',
      idempotentReplay: false,
    });

    // Rezervasyon CONSUMED olmalı ve consumedMovementId çıkış hareketine bağlanmalı
    const savedReservation = await reservationRepo.findById(
      tenantId,
      reserved.value.reservationId,
    );
    expect(savedReservation?.status).toBe(ReservationStatus.CONSUMED);
    expect(savedReservation?.consumedMovementId).toBe(
      consumed.value.movementId,
    );

    // Bakiye = hareketlerin işaretli toplamı (+20 - 15 = 5)
    const bal = await stockRepo.findBalance(
      tenantId,
      warehouseId,
      'prod-monitor',
    );
    const signedSum = stockRepo.calculateSignedMovementSum(
      tenantId,
      warehouseId,
      'prod-monitor',
    );
    expect(bal?.onHand.equals(signedSum)).toBe(true);
    expect(bal?.onHand.toString()).toBe('5');

    // Hem StockReservationConsumed hem StockIssued event'leri toplanmış olmalı
    const events = unitOfWork.getCollectedEvents();
    expect(events).toHaveLength(2);
    expect(events[0]).toBeInstanceOf(StockReservationConsumed);
    expect(events[1]).toBeInstanceOf(StockIssued);
  });

  it('should reject consuming an expired reservation when clock passes expiresAt (Q3)', async () => {
    await receiveHandler.execute({
      warehouseId,
      productId: 'prod-expired',
      quantity: '10',
      unit: 'ADET',
    });

    const reserved = await reserveHandler.execute({
      warehouseId,
      productId: 'prod-expired',
      quantity: '5',
      unit: 'ADET',
      reference: { type: 'SALES_ORDER', id: 'SO-EXP-1' },
      expiresAt: new Date('2026-12-28T10:30:00.000Z'),
    });
    expect(reserved.isSuccess).toBe(true);

    // Saati 11:00'a ilerlet (expiresAt 10:30 idi)
    clock.advanceByMs(60 * 60 * 1000);

    const consumed = await consumeHandler.execute({
      reservationId: reserved.value.reservationId,
    });

    expect(consumed.isFailure).toBe(true);
    expect(consumed.error).toBeInstanceOf(ReservationExpiredError);
  });

  it('should never over-reserve available stock under 25 concurrent reservation requests', async () => {
    await receiveHandler.execute({
      warehouseId,
      productId: 'prod-concurrent-res',
      quantity: '12',
      unit: 'ADET',
    });

    // Stok 12 iken aynı anda 25 adet 1'er birimlik paralel rezervasyon isteği
    const results = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        reserveHandler.execute({
          warehouseId,
          productId: 'prod-concurrent-res',
          quantity: '1',
          unit: 'ADET',
          reference: { type: 'SALES_ORDER', id: `SO-PAR-${i + 1}` },
        }),
      ),
    );

    const succeeded = results.filter((r) => r.isSuccess);
    const failed = results.filter((r) => r.isFailure);

    expect(succeeded).toHaveLength(12);
    expect(failed).toHaveLength(13);
    for (const f of failed) {
      expect(f.error).toBeInstanceOf(InsufficientAvailableStockError);
    }

    const finalBalance = await stockRepo.findBalance(
      tenantId,
      warehouseId,
      'prod-concurrent-res',
    );
    expect(finalBalance?.onHand.toString()).toBe('12');
    expect(finalBalance?.reserved.toString()).toBe('12');
    expect(finalBalance?.availableAmount.toString()).toBe('0');
    expect(reservationRepo.getAll()).toHaveLength(12);
  });
});
