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
import { StockMovement } from '../../domain/entities/stock-movement.entity.js';
import { StockMovementType } from '../../domain/entities/stock-movement-type.enum.js';
import { WarehouseCode } from '../../domain/value-objects/warehouse-code.vo.js';
import { InsufficientStockError } from '../../domain/errors/index.js';
import { ReceiveStockHandler } from '../../application/commands/receive-stock.handler.js';
import { TransferStockHandler } from '../../application/commands/transfer-stock.handler.js';
import { FakeCurrentTenant } from '../../application/testing/fake-current-tenant.js';
import { FixedClock } from '../../application/testing/fixed-clock.js';
import { InventoryPermissions } from '../../application/ports/current-tenant.port.js';
import { ProductLookupStubAdapter } from '../adapters/product-lookup.stub.adapter.js';
import { PrismaWarehouseRepository } from './prisma-warehouse.repository.js';
import { PrismaStockRepository } from './prisma-stock.repository.js';
import { PrismaUnitOfWork } from './prisma-unit-of-work.js';

/**
 * Step 11.2 — TransferStock Entegrasyon ve Deadlock Önleme Testleri (Testcontainers PostgreSQL)
 *
 * Doğrulanan Senaryolar (MODULE_inventory §13 Step 11):
 * 1. Başarılı transfer: Tek transaction'da `TRANSFER_OUT` ve `TRANSFER_IN` hareketleri aynı
 *    `reference` ile yazılır, her iki depo bakiyesi güncellenir ve Outbox'a tek bir
 *    `StockTransferred` event'i kaydedilir.
 * 2. Kaynakta yetersiz stok: Hiçbir hareket, bakiye değişimi veya Outbox event'i oluşmaz.
 * 3. Atomik rollback: İkinci hareket yazılırken hata oluşursa birinci hareket ve bakiye
 *    güncellemeleri tamamen geri alınır.
 * 4. Karşılıklı eşzamanlı transferler (A → B ve B → A): Deterministik kilit sırası (`warehouseId`
 *    sıralaması) sayesinde 25 paralel karşılıklı transfer deadlock üretmeden tamamlanır ve
 *    toplam stok korunur.
 */
describe('TransferStock Integration & Deadlock Prevention (Testcontainers)', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let prisma: PrismaClient;

  const tenantId = 'tenant-transfer-01';
  const userId = 'user-clerk-01';
  const now = new Date('2026-11-29T14:00:00.000Z');

  let warehouseRepo: PrismaWarehouseRepository;
  let stockRepo: PrismaStockRepository;
  let uow: PrismaUnitOfWork;
  let receiveHandler: ReceiveStockHandler;
  let transferHandler: TransferStockHandler;
  let warehouseAId: string;
  let warehouseBId: string;

  async function seedWarehouse(id: string, code: string): Promise<Warehouse> {
    const warehouse = Warehouse.create({
      id,
      tenantId,
      code: WarehouseCode.of(code).value,
      name: `Depo ${code}`,
      allowNegativeStock: false,
      createdAt: now,
    }).value;
    warehouse.pullDomainEvents();
    await uow.execute(() => warehouseRepo.save(warehouse));
    return warehouse;
  }

  async function calculateSignedMovementSum(
    warehouseId: string,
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
      .withDatabase('keyzone_transfer_test')
      .withUsername('postgres')
      .withPassword('postgres')
      .start();

    pool = new Pool({
      connectionString: container.getConnectionUri(),
      max: 25,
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
      InventoryPermissions.STOCK_TRANSFER,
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

    transferHandler = new TransferStockHandler(
      warehouseRepo,
      stockRepo,
      productLookup,
      uow,
      clock,
      currentTenant,
      { maxRetries: 80, baseDelayMs: 3 },
    );

    warehouseAId = (await seedWarehouse('wh-01-ankara', 'WH-ANK')).id;
    warehouseBId = (await seedWarehouse('wh-02-istanbul', 'WH-IST')).id;
  }, 120_000);

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
    if (pool) await pool.end();
    if (container) await container.stop();
  }, 60_000);

  it('should persist TRANSFER_OUT and TRANSFER_IN with shared reference, update both balances, and write a single StockTransferred outbox event', async () => {
    const productId = 'prod-transfer-happy';

    await receiveHandler.execute({
      warehouseId: warehouseAId,
      productId,
      quantity: '80',
      unit: 'ADET',
    });

    const result = await transferHandler.execute({
      fromWarehouseId: warehouseAId,
      toWarehouseId: warehouseBId,
      productId,
      quantity: '30.5',
      unit: 'ADET',
      note: 'Ankara -> İstanbul transfer',
    });

    expect(result.isSuccess).toBe(true);
    expect(result.value.fromOnHandAfter).toBe('49.5');
    expect(result.value.toOnHandAfter).toBe('30.5');

    // 1. İki hareket de DB'de var ve aynı reference ile bağlı olmalı
    const outRecord = await prisma.stockMovementRecord.findUnique({
      where: { id: result.value.outMovementId },
    });
    const inRecord = await prisma.stockMovementRecord.findUnique({
      where: { id: result.value.inMovementId },
    });

    expect(outRecord?.type).toBe('TRANSFER_OUT');
    expect(inRecord?.type).toBe('TRANSFER_IN');
    expect(outRecord?.referenceType).toBe('STOCK_TRANSFER');
    expect(inRecord?.referenceType).toBe('STOCK_TRANSFER');
    expect(outRecord?.referenceId).toBe(result.value.transferReference.id);
    expect(inRecord?.referenceId).toBe(result.value.transferReference.id);

    // 2. Her iki depoda da bakiye = hareketlerin işaretli toplamı olmalı
    const balA = await prisma.stockBalanceRecord.findUnique({
      where: {
        tenantId_warehouseId_productId: {
          tenantId,
          warehouseId: warehouseAId,
          productId,
        },
      },
    });
    const balB = await prisma.stockBalanceRecord.findUnique({
      where: {
        tenantId_warehouseId_productId: {
          tenantId,
          warehouseId: warehouseBId,
          productId,
        },
      },
    });

    expect(
      balA?.onHand.equals(
        await calculateSignedMovementSum(warehouseAId, productId),
      ),
    ).toBe(true);
    expect(
      balB?.onHand.equals(
        await calculateSignedMovementSum(warehouseBId, productId),
      ),
    ).toBe(true);

    // 3. Outbox'ta bu transfer referansına ait YALNIZCA 1 adet StockTransferred satırı olmalı
    const outboxEvents = await prisma.outboxEventRecord.findMany({
      where: {
        tenantId,
        eventName: 'StockTransferred',
        aggregateId: result.value.transferReference.id,
      },
    });
    expect(outboxEvents).toHaveLength(1);
  });

  it('should write zero transfer movements when source warehouse has insufficient stock', async () => {
    const productId = 'prod-transfer-insufficient';

    await receiveHandler.execute({
      warehouseId: warehouseAId,
      productId,
      quantity: '15',
      unit: 'ADET',
    });

    const result = await transferHandler.execute({
      fromWarehouseId: warehouseAId,
      toWarehouseId: warehouseBId,
      productId,
      quantity: '20',
      unit: 'ADET',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(InsufficientStockError);

    const transferMovements = await prisma.stockMovementRecord.count({
      where: {
        tenantId,
        productId,
        type: { in: ['TRANSFER_OUT', 'TRANSFER_IN'] },
      },
    });
    expect(transferMovements).toBe(0);
  });

  it('should atomically roll back both balances and TRANSFER_OUT if TRANSFER_IN fails', async () => {
    const productId = 'prod-transfer-rollback';

    await receiveHandler.execute({
      warehouseId: warehouseAId,
      productId,
      quantity: '50',
      unit: 'ADET',
    });

    class FailingInMovementStockRepository extends PrismaStockRepository {
      public override async appendMovement(
        movement: StockMovement,
      ): Promise<void> {
        if (movement.type === StockMovementType.TRANSFER_IN) {
          throw new Error('simulated TRANSFER_IN persistence failure');
        }
        return super.appendMovement(movement);
      }
    }

    const currentTenant = new FakeCurrentTenant(tenantId, userId, [
      InventoryPermissions.STOCK_TRANSFER,
    ]);
    const failingHandler = new TransferStockHandler(
      warehouseRepo,
      new FailingInMovementStockRepository(prisma),
      new ProductLookupStubAdapter(),
      uow,
      new FixedClock(now),
      currentTenant,
      { maxRetries: 1, baseDelayMs: 0 },
    );

    await expect(
      failingHandler.execute({
        fromWarehouseId: warehouseAId,
        toWarehouseId: warehouseBId,
        productId,
        quantity: '20',
        unit: 'ADET',
      }),
    ).rejects.toThrow('simulated TRANSFER_IN persistence failure');

    // Kaynak deponun bakiyesi 50 olarak kalmalı, hiçbir transfer hareketi kalmamalı
    const balA = await prisma.stockBalanceRecord.findUnique({
      where: {
        tenantId_warehouseId_productId: {
          tenantId,
          warehouseId: warehouseAId,
          productId,
        },
      },
    });
    expect(balA?.onHand.toString()).toBe('50');

    const transferMovements = await prisma.stockMovementRecord.count({
      where: {
        tenantId,
        productId,
        type: { in: ['TRANSFER_OUT', 'TRANSFER_IN'] },
      },
    });
    expect(transferMovements).toBe(0);
  });

  it('should complete 25 concurrent bidirectional transfers (15 A->B and 10 B->A) without deadlock and preserve total stock', async () => {
    const productId = 'prod-bidirectional-deadlock-test';

    // Her iki depoya da başlangıçta 100'er adet stok gir (Toplam = 200)
    await receiveHandler.execute({
      warehouseId: warehouseAId,
      productId,
      quantity: '100',
      unit: 'ADET',
    });
    await receiveHandler.execute({
      warehouseId: warehouseBId,
      productId,
      quantity: '100',
      unit: 'ADET',
    });

    // Aynı anda 15 adet A -> B (1'er adet) ve 10 adet B -> A (1'er adet) transferi paralel çalıştır
    const aToBPromises = Array.from({ length: 15 }, (_, i) =>
      transferHandler.execute({
        fromWarehouseId: warehouseAId,
        toWarehouseId: warehouseBId,
        productId,
        quantity: '1',
        unit: 'ADET',
        note: `A->B #${i + 1}`,
      }),
    );

    const bToAPromises = Array.from({ length: 10 }, (_, i) =>
      transferHandler.execute({
        fromWarehouseId: warehouseBId,
        toWarehouseId: warehouseAId,
        productId,
        quantity: '1',
        unit: 'ADET',
        note: `B->A #${i + 1}`,
      }),
    );

    const results = await Promise.all([...aToBPromises, ...bToAPromises]);

    // 1. Hiçbir deadlock veya hata olmadan 25 transferin tamamı başarılı olmalı
    const succeeded = results.filter((r) => r.isSuccess);
    expect(succeeded).toHaveLength(25);

    // 2. Depo A: 100 - 15 + 10 = 95; Depo B: 100 + 15 - 10 = 105 (Toplam = 200)
    const balA = await prisma.stockBalanceRecord.findUnique({
      where: {
        tenantId_warehouseId_productId: {
          tenantId,
          warehouseId: warehouseAId,
          productId,
        },
      },
    });
    const balB = await prisma.stockBalanceRecord.findUnique({
      where: {
        tenantId_warehouseId_productId: {
          tenantId,
          warehouseId: warehouseBId,
          productId,
        },
      },
    });

    expect(balA?.onHand.toString()).toBe('95');
    expect(balB?.onHand.toString()).toBe('105');

    // 3. Her iki depoda da bakiye = hareketlerin işaretli toplamı olmalı
    expect(
      balA?.onHand.equals(
        await calculateSignedMovementSum(warehouseAId, productId),
      ),
    ).toBe(true);
    expect(
      balB?.onHand.equals(
        await calculateSignedMovementSum(warehouseBId, productId),
      ),
    ).toBe(true);

    // 4. Toplam 25 TRANSFER_OUT + 25 TRANSFER_IN = 50 transfer hareketi oluşmuş olmalı
    const outCount = await prisma.stockMovementRecord.count({
      where: { tenantId, productId, type: 'TRANSFER_OUT' },
    });
    const inCount = await prisma.stockMovementRecord.count({
      where: { tenantId, productId, type: 'TRANSFER_IN' },
    });
    expect(outCount).toBe(25);
    expect(inCount).toBe(25);
  }, 60_000);
});
