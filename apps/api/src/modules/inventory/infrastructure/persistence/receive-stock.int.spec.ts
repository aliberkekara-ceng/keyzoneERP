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
import { StockBalance } from '../../domain/entities/stock-balance.entity.js';
import { WarehouseInactiveError } from '../../domain/errors/index.js';
import { ReceiveStockHandler } from '../../application/commands/receive-stock.handler.js';
import { FakeCurrentTenant } from '../../application/testing/fake-current-tenant.js';
import { FixedClock } from '../../application/testing/fixed-clock.js';
import { InventoryPermissions } from '../../application/ports/current-tenant.port.js';
import { ProductLookupStubAdapter } from '../adapters/product-lookup.stub.adapter.js';
import { PrismaWarehouseRepository } from './prisma-warehouse.repository.js';
import { PrismaStockRepository } from './prisma-stock.repository.js';
import { PrismaUnitOfWork } from './prisma-unit-of-work.js';

/**
 * Step 9.3 — ReceiveStock uçtan uca entegrasyon testleri (gerçek PostgreSQL).
 * Not: Testcontainers `postgres` süper kullanıcısıyla bağlanır; bu yüzden bu dosya
 * RLS'in tx içi/dışı davranışını ÖLÇMEZ (RLS süper kullanıcıyı kapsamaz).
 */
describe('ReceiveStock Integration (Testcontainers)', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let prisma: PrismaClient;

  const tenantId = 'tenant-receive-01';
  const userId = 'user-clerk-01';
  const now = new Date('2026-11-23T10:00:00.000Z');

  let warehouseRepo: PrismaWarehouseRepository;
  let stockRepo: PrismaStockRepository;
  let uow: PrismaUnitOfWork;
  let handler: ReceiveStockHandler;
  let warehouseId: string;

  function buildHandler(repo: PrismaStockRepository): ReceiveStockHandler {
    const currentTenant = new FakeCurrentTenant(tenantId, userId, [
      InventoryPermissions.STOCK_RECEIVE,
    ]);
    return new ReceiveStockHandler(
      warehouseRepo,
      repo,
      new ProductLookupStubAdapter(),
      uow,
      new FixedClock(now),
      currentTenant,
    );
  }

  async function seedWarehouse(code: string): Promise<Warehouse> {
    const warehouse = Warehouse.create({
      tenantId,
      code: WarehouseCode.of(code).value,
      name: `Depo ${code}`,
      createdAt: now,
    }).value;
    warehouse.pullDomainEvents();
    await uow.execute(() => warehouseRepo.save(warehouse));
    return warehouse;
  }

  async function sumSignedMovements(productId: string): Promise<Prisma.Decimal> {
    const movements = await prisma.stockMovementRecord.findMany({
      where: { tenantId, warehouseId, productId },
    });
    return movements.reduce(
      (sum, m) => sum.plus(m.quantity),
      new Prisma.Decimal(0),
    );
  }

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('keyzone_receive_test')
      .withUsername('postgres')
      .withPassword('postgres')
      .start();

    pool = new Pool({ connectionString: container.getConnectionUri() });

    for (const dir of ['20261110180000_init_inventory', '20261113100000_init_outbox']) {
      const sql = readFileSync(
        join(process.cwd(), 'prisma', 'migrations', dir, 'migration.sql'),
        'utf-8',
      );
      await pool.query(sql);
    }

    prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
    warehouseRepo = new PrismaWarehouseRepository(prisma);
    stockRepo = new PrismaStockRepository(prisma);
    uow = new PrismaUnitOfWork(
      prisma,
      new FakeCurrentTenant(tenantId, userId, [InventoryPermissions.STOCK_RECEIVE]),
    );
    handler = buildHandler(stockRepo);

    warehouseId = (await seedWarehouse('WH-RCV-01')).id;
  }, 120_000);

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
    if (pool) await pool.end();
    if (container) await container.stop();
  }, 60_000);

  it('should persist movement, balance and StockReceived outbox row together', async () => {
    const result = await handler.execute({
      warehouseId,
      productId: 'prod-happy',
      quantity: '100.5',
      unit: 'ADET',
    });

    expect(result.isSuccess).toBe(true);
    const movementId = result.value.movementId;

    const movement = await prisma.stockMovementRecord.findUnique({
      where: { id: movementId },
    });
    expect(movement?.type).toBe('RECEIPT');
    expect(movement?.quantity.toString()).toBe('100.5');

    const balance = await prisma.stockBalanceRecord.findUnique({
      where: {
        tenantId_warehouseId_productId: {
          tenantId,
          warehouseId,
          productId: 'prod-happy',
        },
      },
    });
    expect(balance?.onHand.toString()).toBe('100.5');

    const outbox = await prisma.outboxEventRecord.findMany({
      where: { aggregateId: movementId },
    });
    expect(outbox).toHaveLength(1);
    expect(outbox[0].eventName).toBe('StockReceived');
    expect(outbox[0].publishedAt).toBeNull();
  });

  it('should keep stock_balances.on_hand equal to the sum of stock_movements', async () => {
    for (const quantity of ['50', '25.75', '0.25']) {
      const result = await handler.execute({
        warehouseId,
        productId: 'prod-sum',
        quantity,
        unit: 'ADET',
      });
      expect(result.isSuccess).toBe(true);
    }

    const balance = await prisma.stockBalanceRecord.findUnique({
      where: {
        tenantId_warehouseId_productId: {
          tenantId,
          warehouseId,
          productId: 'prod-sum',
        },
      },
    });
    const movementSum = await sumSignedMovements('prod-sum');

    expect(balance?.onHand.toString()).toBe('76');
    expect(balance?.onHand.equals(movementSum)).toBe(true);
  });

  it('should create a single movement and outbox row when the same idempotencyKey is sent sequentially', async () => {
    const command = {
      warehouseId,
      productId: 'prod-idem-seq',
      quantity: '40',
      unit: 'ADET',
      idempotencyKey: 'idem-seq-001',
    };

    const first = await handler.execute(command);
    const second = await handler.execute(command);

    expect(first.isSuccess).toBe(true);
    expect(second.isSuccess).toBe(true);
    expect(first.value.idempotentReplay).toBe(false);
    expect(second.value.idempotentReplay).toBe(true);
    expect(second.value.movementId).toBe(first.value.movementId);

    const movements = await prisma.stockMovementRecord.findMany({
      where: { tenantId, productId: 'prod-idem-seq' },
    });
    const outbox = await prisma.outboxEventRecord.findMany({
      where: { aggregateId: first.value.movementId },
    });
    expect(movements).toHaveLength(1);
    expect(outbox).toHaveLength(1);
    expect((await sumSignedMovements('prod-idem-seq')).toString()).toBe('40');
  });

  it('should reject receipt into an inactive warehouse without writing any row', async () => {
    const inactive = await seedWarehouse('WH-RCV-OFF');
    inactive.deactivate();
    inactive.pullDomainEvents();
    await uow.execute(() => warehouseRepo.save(inactive));

    const result = await handler.execute({
      warehouseId: inactive.id,
      productId: 'prod-inactive',
      quantity: '10',
      unit: 'ADET',
    });

    expect(result.isFailure).toBe(true);
    expect(result.error).toBeInstanceOf(WarehouseInactiveError);
    expect(
      await prisma.stockMovementRecord.count({
        where: { tenantId, productId: 'prod-inactive' },
      }),
    ).toBe(0);
    expect(
      await prisma.stockBalanceRecord.count({
        where: { tenantId, productId: 'prod-inactive' },
      }),
    ).toBe(0);
  });

  it('should roll back movement, balance and outbox when a later step fails', async () => {
    class FailingBalanceStockRepository extends PrismaStockRepository {
      public override async saveBalance(_balance: StockBalance): Promise<void> {
        throw new Error('simulated saveBalance failure');
      }
    }
    const failingHandler = buildHandler(new FailingBalanceStockRepository(prisma));

    await expect(
      failingHandler.execute({
        warehouseId,
        productId: 'prod-rollback',
        quantity: '10',
        unit: 'ADET',
      }),
    ).rejects.toThrow('simulated saveBalance failure');

    expect(
      await prisma.stockMovementRecord.count({
        where: { tenantId, productId: 'prod-rollback' },
      }),
    ).toBe(0);
    expect(
      await prisma.stockBalanceRecord.count({
        where: { tenantId, productId: 'prod-rollback' },
      }),
    ).toBe(0);
    expect(
      await prisma.outboxEventRecord.count({
        where: { tenantId, eventName: 'StockReceived', payload: { path: ['productId'], equals: 'prod-rollback' } },
      }),
    ).toBe(0);
  });

  it('should keep exactly one movement/outbox row and a correct balance when the same idempotencyKey arrives in parallel', async () => {
    const command = {
      warehouseId,
      productId: 'prod-idem-parallel',
      quantity: '100',
      unit: 'ADET',
      idempotencyKey: 'idem-parallel-001',
    };

    const outcomes = await Promise.allSettled([
      handler.execute(command),
      handler.execute(command),
    ]);

    // Ölçüm çıktısı: ikinci isteğin sonucu (hata mı, replay mi) görünür kalsın
    console.info(
      'parallel idempotency outcomes:',
      outcomes.map((o) =>
        o.status === 'fulfilled'
          ? `fulfilled (replay=${o.value.isSuccess ? o.value.value.idempotentReplay : 'n/a'})`
          : `rejected (${(o.reason as Error).constructor.name}: ${(o.reason as Error).message.split('\n')[0]})`,
      ),
    );

    // Veri değişmezleri: sonuç ne olursa olsun çift yazım olmamalı
    const movements = await prisma.stockMovementRecord.findMany({
      where: { tenantId, productId: 'prod-idem-parallel' },
    });
    expect(movements).toHaveLength(1);
    const outbox = await prisma.outboxEventRecord.findMany({
      where: { aggregateId: movements[0].id },
    });
    expect(outbox).toHaveLength(1);
    expect((await sumSignedMovements('prod-idem-parallel')).toString()).toBe('100');
  });
});
