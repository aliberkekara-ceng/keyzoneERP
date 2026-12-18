import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import { Warehouse } from '../../domain/entities/warehouse.entity.js';
import { WarehouseCode } from '../../domain/value-objects/warehouse-code.vo.js';
import { MovementAlreadyReversedError } from '../../domain/errors/index.js';
import { ReceiveStockHandler } from '../../application/commands/receive-stock.handler.js';
import { AdjustStockHandler } from '../../application/commands/adjust-stock.handler.js';
import { ReverseMovementHandler } from '../../application/commands/reverse-movement.handler.js';
import { FakeCurrentTenant } from '../../application/testing/fake-current-tenant.js';
import { FixedClock } from '../../application/testing/fixed-clock.js';
import { InventoryPermissions } from '../../application/ports/current-tenant.port.js';
import { ProductLookupStubAdapter } from '../adapters/product-lookup.stub.adapter.js';
import { PrismaWarehouseRepository } from './prisma-warehouse.repository.js';
import { PrismaStockRepository } from './prisma-stock.repository.js';
import { PrismaUnitOfWork } from './prisma-unit-of-work.js';

/**
 * Step 12.2 — AdjustStock & ReverseMovement Entegrasyon Testleri (Testcontainers PostgreSQL)
 *
 * Doğrulanan Senaryolar (MODULE_inventory §13 Step 12):
 * 1. AdjustStock (IN ve OUT): Sayım düzeltmesi hareketleri append-only olarak yazılır,
 *    `createdBy` ve `note` (gerekçe) audit alanları doludur ve Outbox'a `StockAdjusted` yazılır.
 * 2. ReverseMovement: Orijinal hareket üzerinde UPDATE/DELETE yapılmadan (trigger zaten engeller)
 *    `reverses_movement_id` dolu yeni bir ters hareket eklenir ve bakiye eski haline döner.
 * 3. Çift ters çevirme engeli: Aynı hareket ikinci kez tersine çevrilmek istendiğinde
 *    `MovementAlreadyReversedError` döner ve ikinci bir ters kayıt oluşmaz.
 */
describe('AdjustStock & ReverseMovement Integration (Testcontainers)', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let prisma: PrismaClient;

  const tenantId = 'tenant-adjust-rev-01';
  const userId = 'user-auditor-01';
  const now = new Date('2026-11-29T19:00:00.000Z');

  let warehouseRepo: PrismaWarehouseRepository;
  let stockRepo: PrismaStockRepository;
  let uow: PrismaUnitOfWork;
  let receiveHandler: ReceiveStockHandler;
  let adjustHandler: AdjustStockHandler;
  let reverseHandler: ReverseMovementHandler;
  let warehouseId: string;

  async function calculateSignedMovementSum(
    productId: string,
  ): Promise<Prisma.Decimal> {
    const movements = await prisma.stockMovementRecord.findMany({
      where: { tenantId, warehouseId, productId },
    });

    return movements.reduce((sum, m) => {
      const isInbound =
        m.type === 'RECEIPT' ||
        m.type === 'TRANSFER_IN' ||
        m.type === 'ADJUSTMENT_IN';
      return isInbound ? sum.plus(m.quantity) : sum.minus(m.quantity);
    }, new Prisma.Decimal(0));
  }

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('keyzone_adjust_reverse_test')
      .withUsername('postgres')
      .withPassword('postgres')
      .start();

    pool = new Pool({
      connectionString: container.getConnectionUri(),
      max: 15,
    });

    for (const dir of [
      '20261110180000_init_inventory',
      '20261113100000_init_outbox',
    ]) {
      const sql = readFileSync(
        join(process.cwd(), 'prisma', 'migrations', dir, 'migration.sql'),
        'utf-8',
      );
      await pool.query(sql);
    }

    prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    warehouseRepo = new PrismaWarehouseRepository(prisma);
    stockRepo = new PrismaStockRepository(prisma);

    const currentTenant = new FakeCurrentTenant(tenantId, userId, [
      InventoryPermissions.STOCK_RECEIVE,
      InventoryPermissions.STOCK_ISSUE,
      InventoryPermissions.STOCK_ADJUST,
    ]);
    uow = new PrismaUnitOfWork(prisma, currentTenant);
    const productLookup = new ProductLookupStubAdapter();
    const clock = new FixedClock(now);

    receiveHandler = new ReceiveStockHandler(
      warehouseRepo,
      stockRepo,
      productLookup,
      uow,
      clock,
      currentTenant,
    );

    adjustHandler = new AdjustStockHandler(
      warehouseRepo,
      stockRepo,
      productLookup,
      uow,
      clock,
      currentTenant,
    );

    reverseHandler = new ReverseMovementHandler(
      warehouseRepo,
      stockRepo,
      uow,
      clock,
      currentTenant,
    );

    const warehouse = Warehouse.create({
      tenantId,
      code: WarehouseCode.of('WH-AUDIT').value,
      name: 'Denetim Deposu',
      allowNegativeStock: false,
      createdAt: now,
    }).value;
    warehouse.pullDomainEvents();
    await uow.execute(() => warehouseRepo.save(warehouse));
    warehouseId = warehouse.id;
  }, 120_000);

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
    if (pool) await pool.end();
    if (container) await container.stop();
  }, 60_000);

  it('should persist ADJUSTMENT_IN and ADJUSTMENT_OUT with audit fields and StockAdjusted outbox events', async () => {
    const productId = 'prod-adj-db-01';

    const adjIn = await adjustHandler.execute({
      warehouseId,
      productId,
      direction: 'IN',
      quantity: '50',
      unit: 'ADET',
      reason: 'Açılış sayım fazlası',
    });
    expect(adjIn.isSuccess).toBe(true);

    const adjOut = await adjustHandler.execute({
      warehouseId,
      productId,
      direction: 'OUT',
      quantity: '8.5',
      unit: 'ADET',
      reason: 'Su baskını hasar tutanağı',
    });
    expect(adjOut.isSuccess).toBe(true);
    expect(adjOut.value.onHandAfter).toBe('41.5');

    // Audit alanları (created_by ve note) DB'de dolu olmalı
    const movements = await prisma.stockMovementRecord.findMany({
      where: { tenantId, warehouseId, productId },
      orderBy: { createdAt: 'asc' },
    });
    expect(movements).toHaveLength(2);
    expect(movements[0].type).toBe('ADJUSTMENT_IN');
    expect(movements[0].createdBy).toBe(userId);
    expect(movements[0].note).toBe('Açılış sayım fazlası');
    expect(movements[1].type).toBe('ADJUSTMENT_OUT');
    expect(movements[1].createdBy).toBe(userId);
    expect(movements[1].note).toBe('Su baskını hasar tutanağı');

    // Bakiye = hareketlerin işaretli toplamı (50 - 8.5 = 41.5)
    const balance = await prisma.stockBalanceRecord.findUnique({
      where: {
        tenantId_warehouseId_productId: {
          tenantId,
          warehouseId,
          productId,
        },
      },
    });
    expect(
      balance?.onHand.equals(await calculateSignedMovementSum(productId)),
    ).toBe(true);
  });

  it('should reverse a movement without UPDATE/DELETE on stock_movements and reject double reversal', async () => {
    const productId = 'prod-rev-db-01';

    // 1. Önce 100 adet normal giriş, ardından 30 adet hatalı ikinci giriş yapalım
    await receiveHandler.execute({
      warehouseId,
      productId,
      quantity: '100',
      unit: 'ADET',
    });
    const wrongReceipt = await receiveHandler.execute({
      warehouseId,
      productId,
      quantity: '30',
      unit: 'ADET',
    });
    expect(wrongReceipt.value.onHandAfter).toBe('130');

    // 2. Hatalı 30 adetlik girişi ters kayıtla iptal et (stock_movements'ta UPDATE/DELETE trigger'ı aktif!)
    const reversal = await reverseHandler.execute({
      movementId: wrongReceipt.value.movementId,
      reason: 'Mükerrer girilen irsaliye satırı iptali',
    });

    expect(reversal.isSuccess).toBe(true);
    expect(reversal.value.onHandAfter).toBe('100');
    expect(reversal.value.reversalType).toBe('ADJUSTMENT_OUT');

    // 3. DB'de 3 hareket de append-only olarak durmalı ve ters hareket reverses_movement_id taşımalı
    const reversalRecord = await prisma.stockMovementRecord.findUnique({
      where: { id: reversal.value.reversalMovementId },
    });
    expect(reversalRecord?.reversesMovementId).toBe(
      wrongReceipt.value.movementId,
    );
    expect(reversalRecord?.createdBy).toBe(userId);
    expect(reversalRecord?.note).toBe('Mükerrer girilen irsaliye satırı iptali');

    // 4. Bakiye = hareketlerin işaretli toplamı (100 + 30 - 30 = 100)
    const balance = await prisma.stockBalanceRecord.findUnique({
      where: {
        tenantId_warehouseId_productId: {
          tenantId,
          warehouseId,
          productId,
        },
      },
    });
    expect(balance?.onHand.toString()).toBe('100');
    expect(
      balance?.onHand.equals(await calculateSignedMovementSum(productId)),
    ).toBe(true);

    // 5. Aynı hareketi ikinci kez ters çevirme denemesi reddedilmeli
    const secondReversal = await reverseHandler.execute({
      movementId: wrongReceipt.value.movementId,
      reason: 'İkinci iptal denemesi',
    });
    expect(secondReversal.isFailure).toBe(true);
    expect(secondReversal.error).toBeInstanceOf(MovementAlreadyReversedError);
  });
});
