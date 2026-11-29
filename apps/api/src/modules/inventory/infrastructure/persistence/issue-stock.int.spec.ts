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
import { InsufficientStockError } from '../../domain/errors/index.js';
import { ReceiveStockHandler } from '../../application/commands/receive-stock.handler.js';
import { IssueStockHandler } from '../../application/commands/issue-stock.handler.js';
import { FakeCurrentTenant } from '../../application/testing/fake-current-tenant.js';
import { FixedClock } from '../../application/testing/fixed-clock.js';
import { InventoryPermissions } from '../../application/ports/current-tenant.port.js';
import { ProductLookupStubAdapter } from '../adapters/product-lookup.stub.adapter.js';
import { PrismaWarehouseRepository } from './prisma-warehouse.repository.js';
import { PrismaStockRepository } from './prisma-stock.repository.js';
import { PrismaUnitOfWork } from './prisma-unit-of-work.js';

/**
 * Step 10.3 — IssueStock Eşzamanlılık (Concurrency) Entegrasyon Testleri (Testcontainers PostgreSQL)
 *
 * Doğrulanan Senaryolar (MODULE_inventory §13 Step 10 & ADR-0010):
 * 1. Negatif stok kapalı depoda: Başlangıç stoku 30 iken aynı anda 50 paralel 1'er adetlik çıkış
 *    isteği gönderildiğinde tam 30 istek başarılı olur, 20 istek `InsufficientStockError` alır,
 *    bakiye tam 0 olur (asla negatife düşmez), `bakiye = hareketlerin işaretli toplamı` korunur
 *    ve Outbox tablosuna tam 30 adet `StockIssued` event'i yazılır.
 * 2. Negatif stok izinli depoda: Başlangıç stoku 30 iken aynı anda 50 paralel 1'er adetlik çıkış
 *    isteği gönderildiğinde 50 isteğin tamamı başarılı olur ve bakiye tam -20 olur.
 */
describe('IssueStock Concurrency Integration (Testcontainers)', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let prisma: PrismaClient;

  const tenantId = 'tenant-issue-concurrency-01';
  const userId = 'user-clerk-01';
  const now = new Date('2026-11-29T10:00:00.000Z');

  let warehouseRepo: PrismaWarehouseRepository;
  let stockRepo: PrismaStockRepository;
  let uow: PrismaUnitOfWork;
  let receiveHandler: ReceiveStockHandler;
  let issueHandler: IssueStockHandler;

  async function seedWarehouse(
    code: string,
    allowNegativeStock: boolean,
  ): Promise<Warehouse> {
    const warehouse = Warehouse.create({
      tenantId,
      code: WarehouseCode.of(code).value,
      name: `Depo ${code}`,
      allowNegativeStock,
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
      .withDatabase('keyzone_issue_concurrency_test')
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
      InventoryPermissions.STOCK_ISSUE,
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

    issueHandler = new IssueStockHandler(
      warehouseRepo,
      stockRepo,
      productLookup,
      uow,
      clock,
      currentTenant,
      { maxRetries: 100, baseDelayMs: 3 },
    );
  }, 120_000);

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
    if (pool) await pool.end();
    if (container) await container.stop();
  }, 60_000);

  it('should allow exactly 30 of 50 parallel issues when initial stock is 30 and allowNegativeStock is false', async () => {
    const strictWarehouse = await seedWarehouse('WH-STRICT-01', false);
    const productId = 'prod-strict-50';

    // 1. Başlangıç stoku olarak 30 adet giriş yap
    const receipt = await receiveHandler.execute({
      warehouseId: strictWarehouse.id,
      productId,
      quantity: '30',
      unit: 'ADET',
    });
    expect(receipt.isSuccess).toBe(true);

    // 2. Aynı anda 50 adet paralel 1'er adetlik çıkış isteği gönder
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        issueHandler.execute({
          warehouseId: strictWarehouse.id,
          productId,
          quantity: '1',
          unit: 'ADET',
          note: `Paralel çıkış #${i + 1}`,
        }),
      ),
    );

    const succeeded = results.filter((r) => r.isSuccess);
    const failed = results.filter((r) => r.isFailure);

    // 3. Tam 30 başarılı, tam 20 InsufficientStockError olmalı
    expect(succeeded).toHaveLength(30);
    expect(failed).toHaveLength(20);
    for (const failResult of failed) {
      expect(failResult.error).toBeInstanceOf(InsufficientStockError);
    }

    // 4. Bakiye tam 0 olmalı (asla negatife düşmemeli) ve hareketlerin işaretli toplamına eşit olmalı
    const finalBalance = await prisma.stockBalanceRecord.findUnique({
      where: {
        tenantId_warehouseId_productId: {
          tenantId,
          warehouseId: strictWarehouse.id,
          productId,
        },
      },
    });
    const signedMovementSum = await calculateSignedMovementSum(
      strictWarehouse.id,
      productId,
    );

    expect(finalBalance?.onHand.toString()).toBe('0');
    expect(finalBalance?.onHand.equals(signedMovementSum)).toBe(true);
    // 1 ilk giriş + 30 başarılı çıkış = version 31
    expect(finalBalance?.version).toBe(31);

    // 5. Hareket ve Outbox tablolarında tam 30 adet çıkış kaydı olmalı (rollback olan denemelerden hayalet kayıt kalmamalı)
    const issueMovements = await prisma.stockMovementRecord.findMany({
      where: {
        tenantId,
        warehouseId: strictWarehouse.id,
        productId,
        type: 'ISSUE',
      },
    });
    expect(issueMovements).toHaveLength(30);

    const movementIds = issueMovements.map((m) => m.id);
    const outboxEvents = await prisma.outboxEventRecord.findMany({
      where: {
        tenantId,
        eventName: 'StockIssued',
        aggregateId: { in: movementIds },
      },
    });
    expect(outboxEvents).toHaveLength(30);
  }, 60_000);

  it('should allow all 50 parallel issues and reach balance -20 when initial stock is 30 and allowNegativeStock is true', async () => {
    const flexWarehouse = await seedWarehouse('WH-FLEX-01', true);
    const productId = 'prod-flex-50';

    // 1. Başlangıç stoku olarak 30 adet giriş yap
    const receipt = await receiveHandler.execute({
      warehouseId: flexWarehouse.id,
      productId,
      quantity: '30',
      unit: 'ADET',
    });
    expect(receipt.isSuccess).toBe(true);

    // 2. Aynı anda 50 adet paralel 1'er adetlik çıkış isteği gönder
    const results = await Promise.all(
      Array.from({ length: 50 }, (_, i) =>
        issueHandler.execute({
          warehouseId: flexWarehouse.id,
          productId,
          quantity: '1',
          unit: 'ADET',
          note: `Esnek depo paralel çıkış #${i + 1}`,
        }),
      ),
    );

    const succeeded = results.filter((r) => r.isSuccess);
    const failed = results.filter((r) => r.isFailure);

    // 3. Negatif stok izinli depoda 50 isteğin tamamı başarılı olmalı
    expect(succeeded).toHaveLength(50);
    expect(failed).toHaveLength(0);

    // 4. Bakiye tam -20 olmalı ve hareketlerin işaretli toplamına eşit olmalı
    const finalBalance = await prisma.stockBalanceRecord.findUnique({
      where: {
        tenantId_warehouseId_productId: {
          tenantId,
          warehouseId: flexWarehouse.id,
          productId,
        },
      },
    });
    const signedMovementSum = await calculateSignedMovementSum(
      flexWarehouse.id,
      productId,
    );

    expect(finalBalance?.onHand.toString()).toBe('-20');
    expect(finalBalance?.onHand.equals(signedMovementSum)).toBe(true);
    // 1 ilk giriş + 50 başarılı çıkış = version 51
    expect(finalBalance?.version).toBe(51);

    const issueMovements = await prisma.stockMovementRecord.findMany({
      where: {
        tenantId,
        warehouseId: flexWarehouse.id,
        productId,
        type: 'ISSUE',
      },
    });
    expect(issueMovements).toHaveLength(50);
  }, 60_000);
});
