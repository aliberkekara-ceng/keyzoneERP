import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { Warehouse } from '../../domain/entities/warehouse.entity.js';
import { WarehouseCode } from '../../domain/value-objects/warehouse-code.vo.js';
import { CreateWarehouseHandler } from '../../application/commands/create-warehouse.handler.js';
import { FakeCurrentTenant } from '../../application/testing/fake-current-tenant.js';
import { FixedClock } from '../../application/testing/fixed-clock.js';
import { InventoryPermissions } from '../../application/ports/current-tenant.port.js';
import {
  IdempotentEventConsumer,
  OutboxRelayService,
  type OutboxEventHandler,
  type OutboxMessage,
} from '../../../../shared/infrastructure/outbox/index.js';
import { PrismaWarehouseRepository } from './prisma-warehouse.repository.js';
import { PrismaUnitOfWork } from './prisma-unit-of-work.js';

describe('Transactional Outbox & Idempotent Consumer Integration (Testcontainers)', () => {
  let container: StartedPostgreSqlContainer;
  let pool: Pool;
  let prisma: PrismaClient;

  const tenantId = 'tenant-outbox-01';
  const userId = 'user-admin-01';

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('keyzone_outbox_test')
      .withUsername('postgres')
      .withPassword('postgres')
      .start();

    pool = new Pool({
      connectionString: container.getConnectionUri(),
    });

    const initInventorySql = readFileSync(
      join(
        process.cwd(),
        'prisma',
        'migrations',
        '20261110180000_init_inventory',
        'migration.sql',
      ),
      'utf-8',
    );
    const initOutboxSql = readFileSync(
      join(
        process.cwd(),
        'prisma',
        'migrations',
        '20261113100000_init_outbox',
        'migration.sql',
      ),
      'utf-8',
    );

    await pool.query(initInventorySql);
    await pool.query(initOutboxSql);

    const adapter = new PrismaPg(pool);
    prisma = new PrismaClient({ adapter });
  }, 120_000);

  afterAll(async () => {
    if (prisma) await prisma.$disconnect();
    if (pool) await pool.end();
    if (container) await container.stop();
  }, 60_000);

  it('should persist business data and WarehouseCreated outbox event atomically in the same transaction', async () => {
    const warehouseRepo = new PrismaWarehouseRepository(prisma);
    const currentTenant = new FakeCurrentTenant(tenantId, userId, [
      InventoryPermissions.WAREHOUSE_MANAGE,
    ]);
    const uow = new PrismaUnitOfWork(prisma, currentTenant);
    const clock = new FixedClock(new Date('2026-11-13T10:00:00.000Z'));

    const handler = new CreateWarehouseHandler(
      warehouseRepo,
      uow,
      clock,
      currentTenant,
    );

    const result = await handler.execute({
      code: 'WH-OUTBOX-01',
      name: 'Outbox Merkez Depo',
      allowNegativeStock: false,
    });

    expect(result.isSuccess).toBe(true);
    const createdId = result.value.id;

    // 1. İş verisi (warehouse) kaydedilmiş olmalı
    const savedWarehouse = await warehouseRepo.findById(tenantId, createdId);
    expect(savedWarehouse).not.toBeNull();
    expect(savedWarehouse!.code.value).toBe('WH-OUTBOX-01');

    // 2. Outbox event'i aynı transaction'da yazılmış olmalı
    const outboxEvents = await prisma.outboxEventRecord.findMany({
      where: { aggregateId: createdId },
    });
    expect(outboxEvents).toHaveLength(1);
    expect(outboxEvents[0].eventName).toBe('WarehouseCreated');
    expect(outboxEvents[0].aggregateType).toBe('Warehouse');
    expect(outboxEvents[0].tenantId).toBe(tenantId);
    expect(outboxEvents[0].publishedAt).toBeNull();

    const payload = outboxEvents[0].payload as Record<string, unknown>;
    expect(payload['code']).toBe('WH-OUTBOX-01');
  });

  it('should roll back BOTH warehouse and outbox event when transaction fails (no phantom events)', async () => {
    const warehouseRepo = new PrismaWarehouseRepository(prisma);
    const currentTenant = new FakeCurrentTenant(tenantId, userId);
    const uow = new PrismaUnitOfWork(prisma, currentTenant);

    const warehouse = Warehouse.create({
      id: 'wh-rollback-test-1',
      tenantId,
      code: WarehouseCode.of('WH-FAIL-01').value,
      name: 'Hata Alacak Depo',
    }).value;

    await expect(
      uow.execute(async () => {
        await warehouseRepo.save(warehouse);
        uow.collectEvents(warehouse.pullDomainEvents());

        // Commit öncesi beklenmeyen hata simülasyonu
        throw new Error('Simulated database/business failure before commit');
      }),
    ).rejects.toThrow('Simulated database/business failure before commit');

    // Ne depo ne de outbox kaydı veritabanında olmamalı
    const savedWarehouse = await warehouseRepo.findById(tenantId, warehouse.id);
    expect(savedWarehouse).toBeNull();

    const outboxEvents = await prisma.outboxEventRecord.findMany({
      where: { aggregateId: warehouse.id },
    });
    expect(outboxEvents).toHaveLength(0);
  });

  it('should deliver events via OutboxRelay and guarantee single side-effect under duplicate delivery (Idempotent Consumer)', async () => {
    const sideEffects: string[] = [];

    const auditHandler: OutboxEventHandler = {
      consumerName: 'AuditLogConsumer',
      supports: (eventName) => eventName === 'WarehouseCreated',
      handle: async (msg: OutboxMessage) => {
        sideEffects.push(`${msg.id}:${msg.aggregateId}`);
      },
    };

    const relay = new OutboxRelayService(prisma, [auditHandler]);

    // 1. İlk yayınlama: bekleyen WarehouseCreated event'ini işler
    const firstRun = await relay.publishPendingEvents();
    expect(firstRun.polledCount).toBe(1);
    expect(firstRun.publishedCount).toBe(1);
    expect(firstRun.failedCount).toBe(0);
    expect(sideEffects).toHaveLength(1);

    const outboxRecord = await prisma.outboxEventRecord.findFirstOrThrow({
      where: { eventName: 'WarehouseCreated' },
    });
    expect(outboxRecord.publishedAt).not.toBeNull();

    // 2. Ağ kesintisi simülasyonu: published_at NULL kalmış ve relay aynı event'i ikinci kez dağıtmış olsun
    await prisma.outboxEventRecord.update({
      where: { id: outboxRecord.id },
      data: { publishedAt: null },
    });

    const secondRun = await relay.publishPendingEvents();
    expect(secondRun.polledCount).toBe(1);
    expect(secondRun.publishedCount).toBe(1);

    // Yan etki HALA 1 adet olmalı (ikinci kez işlenmemeli!)
    expect(sideEffects).toHaveLength(1);

    // 3. Farklı bir tüketici (NotificationConsumer) aynı event'i bağımsız olarak 1 kez işleyebilmeli
    const notifications: string[] = [];
    const notificationHandler: OutboxEventHandler = {
      consumerName: 'NotificationConsumer',
      supports: (eventName) => eventName === 'WarehouseCreated',
      handle: async (msg: OutboxMessage) => {
        notifications.push(msg.aggregateId);
      },
    };

    const idempotentConsumer = new IdempotentEventConsumer(prisma);
    const msg: OutboxMessage = {
      id: outboxRecord.id,
      tenantId: outboxRecord.tenantId,
      aggregateType: outboxRecord.aggregateType,
      aggregateId: outboxRecord.aggregateId,
      eventName: outboxRecord.eventName,
      eventVersion: outboxRecord.eventVersion,
      payload: outboxRecord.payload as Record<string, unknown>,
      occurredAt: outboxRecord.occurredAt,
    };

    const firstNotification = await idempotentConsumer.consume(
      msg,
      notificationHandler,
    );
    const duplicateNotification = await idempotentConsumer.consume(
      msg,
      notificationHandler,
    );

    expect(firstNotification).toBe(true);
    expect(duplicateNotification).toBe(false);
    expect(notifications).toHaveLength(1);
  });
});

