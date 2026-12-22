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
import { ReceiveStockHandler } from '../../application/commands/receive-stock.handler.js';
import { IssueStockHandler } from '../../application/commands/issue-stock.handler.js';
import { TransferStockHandler } from '../../application/commands/transfer-stock.handler.js';
import { GetStockBalanceHandler } from '../../application/queries/get-stock-balance.handler.js';
import { ListStockBalancesHandler } from '../../application/queries/list-stock-balances.handler.js';
import { ListStockMovementsHandler } from '../../application/queries/list-stock-movements.handler.js';
import { GetMovementHistoryForProductHandler } from '../../application/queries/get-movement-history-for-product.handler.js';
import { FakeCurrentTenant } from '../../application/testing/fake-current-tenant.js';
import { FixedClock } from '../../application/testing/fixed-clock.js';
import { InventoryPermissions } from '../../application/ports/current-tenant.port.js';
import { ProductLookupStubAdapter } from '../adapters/product-lookup.stub.adapter.js';
import { PrismaWarehouseRepository } from '../persistence/prisma-warehouse.repository.js';
import { PrismaStockRepository } from '../persistence/prisma-stock.repository.js';
import { PrismaUnitOfWork } from '../persistence/prisma-unit-of-work.js';
import { PrismaInventoryReadModel } from './prisma-inventory.read-model.js';

/**
 * Step 13.2 — CQRS-lite Inventory Read Model & Query Handlers Entegrasyon Testleri
 *
 * Doğrulanan Senaryolar (MODULE_inventory §13 Step 13):
 * 1. Filtreler: GetStockBalance, ListStockBalances (depo, ürün, onlyPositive),
 *    ListStockMovements (depo, ürün, tip, tarih aralığı) ve GetMovementHistoryForProduct.
 * 2. Cursor-based pagination sınırları: Çoklu sayfa gezinmesi + aynı zaman damgalı (`occurred_at` eşit)
 *    hareketlerde `id` tie-breaker ile satır kaybı/tekrarı olmaması.
 * 3. Tenant izolasyonu: Hem uygulama katmanı hem de gerçek PostgreSQL RLS (`NOBYPASSRLS` rolü) altında
 *    A kiracısının B kiracısının verisini görememesi.
 * 4. 100.000 hareketlik büyük veri setinde sorgu performansı ve `EXPLAIN` çıktısında
 *    beklenen indekslerin (`idx_stock_movements_lookup`, `pk_stock_balances`) kullanıldığının kanıtı.
 */
describe('Inventory CQRS-lite Read Model & Queries Integration (Testcontainers)', () => {
  let container: StartedPostgreSqlContainer;
  let adminPool: Pool;
  let rlsPool: Pool;
  let prisma: PrismaClient;
  let rlsPrisma: PrismaClient;

  const tenantA = 'tenant-query-alpha';
  const tenantB = 'tenant-query-beta';
  const userId = 'user-query-01';
  const baseTime = new Date('2026-12-22T10:00:00.000Z');

  let warehouseRepo: PrismaWarehouseRepository;
  let stockRepo: PrismaStockRepository;
  let readModel: PrismaInventoryReadModel;
  let rlsReadModel: PrismaInventoryReadModel;

  let whA1Id: string;
  let whA2Id: string;
  let whB1Id: string;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('keyzone_read_model_test')
      .withUsername('postgres')
      .withPassword('postgres')
      .start();

    adminPool = new Pool({
      connectionString: container.getConnectionUri(),
      max: 10,
    });

    for (const dir of [
      '20261110180000_init_inventory',
      '20261113100000_init_outbox',
    ]) {
      const sql = readFileSync(
        join(process.cwd(), 'prisma', 'migrations', dir, 'migration.sql'),
        'utf-8',
      );
      await adminPool.query(sql);
    }

    // RLS savunma hattını gerçek NOBYPASSRLS rolüyle doğrulamak için uygulama kullanıcısı oluştur
    await adminPool.query(`
      CREATE ROLE app_read_user LOGIN PASSWORD 'app_read_secret' NOSUPERUSER NOBYPASSRLS;
      GRANT USAGE ON SCHEMA inventory TO app_read_user;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA inventory TO app_read_user;
    `);

    const rlsUri = new URL(container.getConnectionUri());
    rlsUri.username = 'app_read_user';
    rlsUri.password = 'app_read_secret';
    rlsPool = new Pool({
      connectionString: rlsUri.toString(),
      max: 5,
    });

    prisma = new PrismaClient({ adapter: new PrismaPg(adminPool) });
    rlsPrisma = new PrismaClient({ adapter: new PrismaPg(rlsPool) });

    warehouseRepo = new PrismaWarehouseRepository(prisma);
    stockRepo = new PrismaStockRepository(prisma);
    readModel = new PrismaInventoryReadModel(prisma);
    rlsReadModel = new PrismaInventoryReadModel(rlsPrisma);

    // Başlangıç test verilerini gerçek Command Handler'lar üzerinden oluştur
    const tenantACtx = new FakeCurrentTenant(tenantA, userId, [
      InventoryPermissions.STOCK_RECEIVE,
      InventoryPermissions.STOCK_ISSUE,
      InventoryPermissions.STOCK_TRANSFER,
      InventoryPermissions.STOCK_READ,
      InventoryPermissions.STOCK_BACKDATE,
    ]);
    const uowA = new PrismaUnitOfWork(prisma, tenantACtx);
    const lookup = new ProductLookupStubAdapter();
    const clock = new FixedClock(baseTime);

    const whA1 = Warehouse.create({
      id: 'wh-a-01',
      tenantId: tenantA,
      code: WarehouseCode.of('WH-IST').value,
      name: 'İstanbul Depo',
      allowNegativeStock: false,
      createdAt: baseTime,
    }).value;
    whA1.pullDomainEvents();

    const whA2 = Warehouse.create({
      id: 'wh-a-02',
      tenantId: tenantA,
      code: WarehouseCode.of('WH-ANK').value,
      name: 'Ankara Depo',
      allowNegativeStock: false,
      createdAt: baseTime,
    }).value;
    whA2.pullDomainEvents();

    await uowA.execute(async () => {
      await warehouseRepo.save(whA1);
      await warehouseRepo.save(whA2);
    });
    whA1Id = whA1.id;
    whA2Id = whA2.id;

    const receiveA = new ReceiveStockHandler(
      warehouseRepo,
      stockRepo,
      lookup,
      uowA,
      clock,
      tenantACtx,
    );
    const issueA = new IssueStockHandler(
      warehouseRepo,
      stockRepo,
      lookup,
      uowA,
      clock,
      tenantACtx,
    );
    const transferA = new TransferStockHandler(
      warehouseRepo,
      stockRepo,
      lookup,
      uowA,
      clock,
      tenantACtx,
    );

    // prod-cable: +100 (09:00), -30 (09:30), transfer 20 WH-IST -> WH-ANK (10:00 — aynı occurred_at ile 2 hareket!)
    await receiveA.execute({
      warehouseId: whA1Id,
      productId: 'prod-cable',
      quantity: '100',
      unit: 'M',
      occurredAt: new Date('2026-12-22T09:00:00.000Z'),
    });
    await issueA.execute({
      warehouseId: whA1Id,
      productId: 'prod-cable',
      quantity: '30',
      unit: 'M',
      occurredAt: new Date('2026-12-22T09:30:00.000Z'),
    });
    await transferA.execute({
      fromWarehouseId: whA1Id,
      toWarehouseId: whA2Id,
      productId: 'prod-cable',
      quantity: '20',
      unit: 'M',
      occurredAt: new Date('2026-12-22T10:00:00.000Z'),
    });

    // prod-zero: +15 ve -15 -> onHand = 0 (onlyPositive filtresini test etmek için)
    await receiveA.execute({
      warehouseId: whA1Id,
      productId: 'prod-zero',
      quantity: '15',
      unit: 'ADET',
      occurredAt: new Date('2026-12-22T08:00:00.000Z'),
    });
    await issueA.execute({
      warehouseId: whA1Id,
      productId: 'prod-zero',
      quantity: '15',
      unit: 'ADET',
      occurredAt: new Date('2026-12-22T08:30:00.000Z'),
    });

    // Tenant B verisi (izolasyon testi için)
    const tenantBCtx = new FakeCurrentTenant(tenantB, 'user-b-01', [
      InventoryPermissions.STOCK_RECEIVE,
      InventoryPermissions.STOCK_READ,
    ]);
    const uowB = new PrismaUnitOfWork(prisma, tenantBCtx);
    const whB1 = Warehouse.create({
      id: 'wh-b-01',
      tenantId: tenantB,
      code: WarehouseCode.of('WH-IST').value,
      name: 'Tenant B İstanbul Depo',
      allowNegativeStock: false,
      createdAt: baseTime,
    }).value;
    whB1.pullDomainEvents();
    await uowB.execute(() => warehouseRepo.save(whB1));
    whB1Id = whB1.id;

    const receiveB = new ReceiveStockHandler(
      warehouseRepo,
      stockRepo,
      lookup,
      uowB,
      clock,
      tenantBCtx,
    );
    await receiveB.execute({
      warehouseId: whB1Id,
      productId: 'prod-cable',
      quantity: '777',
      unit: 'M',
    });
  }, 120_000);

  afterAll(async () => {
    if (rlsPrisma) await rlsPrisma.$disconnect();
    if (prisma) await prisma.$disconnect();
    if (rlsPool) await rlsPool.end();
    if (adminPool) await adminPool.end();
    if (container) await container.stop();
  }, 60_000);

  it('should return accurate balance DTO with warehouse join and filter balances with cursor pagination', async () => {
    const tenantACtx = new FakeCurrentTenant(tenantA, userId, [
      InventoryPermissions.STOCK_READ,
    ]);
    const getBalance = new GetStockBalanceHandler(readModel, tenantACtx);
    const listBalances = new ListStockBalancesHandler(readModel, tenantACtx);

    // 1. GetStockBalance: WH-IST prod-cable = 100 - 30 - 20 = 50
    const single = await getBalance.execute({
      warehouseId: whA1Id,
      productId: 'prod-cable',
    });
    expect(single.isSuccess).toBe(true);
    expect(single.value).toMatchObject({
      warehouseId: whA1Id,
      warehouseCode: 'WH-IST',
      warehouseName: 'İstanbul Depo',
      productId: 'prod-cable',
      unit: 'M',
      onHand: '50',
      reserved: '0',
      available: '50',
    });

    // 2. ListStockBalances: onlyPositive = true -> prod-zero (0) elenmeli, yalnız 2 pozitif bakiye gelmeli
    const positiveOnly = await listBalances.execute({ onlyPositive: true });
    expect(positiveOnly.isSuccess).toBe(true);
    expect(positiveOnly.value.items).toHaveLength(2);
    expect(
      positiveOnly.value.items.map((i) => `${i.warehouseId}:${i.productId}`),
    ).toEqual(['wh-a-01:prod-cable', 'wh-a-02:prod-cable']);

    // 3. ListStockBalances: tüm bakiyeleri (3 satır) limit=2 ile cursor sayfalama
    const page1 = await listBalances.execute({ limit: 2 });
    expect(page1.value.items).toHaveLength(2);
    expect(page1.value.hasMore).toBe(true);

    const page2 = await listBalances.execute({
      limit: 2,
      cursor: page1.value.nextCursor!,
    });
    expect(page2.value.items).toHaveLength(1);
    expect(page2.value.hasMore).toBe(false);
    expect(page2.value.nextCursor).toBeNull();
  });

  it('should filter movements and paginate with tie-breaker cursor without losing equal-timestamp transfer rows', async () => {
    const tenantACtx = new FakeCurrentTenant(tenantA, userId, [
      InventoryPermissions.STOCK_READ,
    ]);
    const listMovements = new ListStockMovementsHandler(readModel, tenantACtx);
    const productHistory = new GetMovementHistoryForProductHandler(
      readModel,
      tenantACtx,
    );

    // 1. Tip filtresi: yalnızca ISSUE
    const issuesOnly = await listMovements.execute({ type: 'ISSUE' });
    expect(issuesOnly.isSuccess).toBe(true);
    expect(issuesOnly.value.items).toHaveLength(2);
    expect(issuesOnly.value.items.every((m) => m.type === 'ISSUE')).toBe(true);

    // 2. Tarih aralığı filtresi: 09:00..09:45 arası yalnızca 2 hareket (100 RECEIPT ve 30 ISSUE)
    const inWindow = await listMovements.execute({
      productId: 'prod-cable',
      fromOccurredAt: new Date('2026-12-22T09:00:00.000Z'),
      toOccurredAt: new Date('2026-12-22T09:45:00.000Z'),
    });
    expect(inWindow.isSuccess).toBe(true);
    expect(inWindow.value.items).toHaveLength(2);

    // 3. GetMovementHistoryForProduct: prod-cable için toplam 4 hareket (RECEIPT, ISSUE, TRANSFER_OUT, TRANSFER_IN)
    // TRANSFER_OUT ve TRANSFER_IN birebir aynı occurred_at (10:00:00.000Z) değerine sahip!
    // limit=1 ile tek tek sayfaladığımızda tie-breaker (id) sayesinde 4 hareketin tamamı eksiksiz ve tekrarsız gelmeli.
    const collectedIds: string[] = [];
    let cursor: string | undefined;

    do {
      const page = await productHistory.execute({
        productId: 'prod-cable',
        limit: 1,
        cursor,
      });
      expect(page.isSuccess).toBe(true);
      expect(page.value.items).toHaveLength(1);
      collectedIds.push(page.value.items[0].id);
      cursor = page.value.nextCursor ?? undefined;
    } while (cursor);

    expect(collectedIds).toHaveLength(4);
    expect(new Set(collectedIds).size).toBe(4);
  });

  it('should enforce strict tenant isolation via both WHERE clause and PostgreSQL RLS (NOBYPASSRLS role)', async () => {
    const tenantACtx = new FakeCurrentTenant(tenantA, userId, [
      InventoryPermissions.STOCK_READ,
    ]);

    // NOBYPASSRLS rolüyle çalışan rlsReadModel üzerinden Tenant A sorgusu
    const listBalancesA = new ListStockBalancesHandler(
      rlsReadModel,
      tenantACtx,
    );
    const listMovementsA = new ListStockMovementsHandler(
      rlsReadModel,
      tenantACtx,
    );
    const getBalanceA = new GetStockBalanceHandler(rlsReadModel, tenantACtx);

    // Tenant A, Tenant B'nin depo ID'sini bilse dahi null almalı (777 bakiyeyi göremez)
    const crossTenantBalance = await getBalanceA.execute({
      warehouseId: whB1Id,
      productId: 'prod-cable',
    });
    expect(crossTenantBalance.isSuccess).toBe(true);
    expect(crossTenantBalance.value).toBeNull();

    const balancesA = await listBalancesA.execute({ productId: 'prod-cable' });
    expect(balancesA.isSuccess).toBe(true);
    expect(
      balancesA.value.items.every((b) => b.warehouseId !== whB1Id),
    ).toBe(true);

    const movementsA = await listMovementsA.execute({
      productId: 'prod-cable',
    });
    expect(movementsA.isSuccess).toBe(true);
    expect(
      movementsA.value.items.every((m) => m.quantity !== '777'),
    ).toBe(true);
  });

  it('should use expected indexes in EXPLAIN and paginate 100,000 movements in fast constant time', async () => {
    const perfTenant = 'tenant-perf-100k';
    const perfWarehouse = 'wh-perf-01';
    const targetProduct = 'prod-perf-7';

    // 1. 1.000 bakiye satırı ve 100.000 hareket satırını doğrudan PostgreSQL generate_series ile hızlıca yükle
    await adminPool.query(
      `
      INSERT INTO inventory.warehouses (id, tenant_id, code, name, is_active, allow_negative_stock, version)
      VALUES ($1, $2, 'WH-PERF', 'Performans Deposu', true, false, 1);
      `,
      [perfWarehouse, perfTenant],
    );

    await adminPool.query(
      `
      INSERT INTO inventory.stock_balances (tenant_id, warehouse_id, product_id, unit_code, on_hand, reserved, version)
      SELECT
        $1,
        $2,
        'prod-perf-' || p,
        'ADET',
        100,
        0,
        1
      FROM generate_series(1, 1000) AS p;
      `,
      [perfTenant, perfWarehouse],
    );

    await adminPool.query(
      `
      INSERT INTO inventory.stock_movements (
        id, tenant_id, type, warehouse_id, product_id, quantity, unit_code, occurred_at, created_by
      )
      SELECT
        'mov-perf-' || lpad(g::text, 7, '0'),
        $1,
        CASE WHEN g % 2 = 0 THEN 'RECEIPT' ELSE 'ISSUE' END,
        $2,
        'prod-perf-' || ((g % 20) + 1),
        1,
        'ADET',
        TIMESTAMPTZ '2026-01-01 00:00:00Z' + (g * INTERVAL '1 second'),
        'perf-seeder'
      FROM generate_series(1, 100000) AS g;
      `,
      [perfTenant, perfWarehouse],
    );

    await adminPool.query('ANALYZE inventory.stock_balances;');
    await adminPool.query('ANALYZE inventory.stock_movements;');

    // 2. EXPLAIN kontrolü — ListStockMovements (`idx_stock_movements_lookup` kullanılmalı, Seq Scan olmamalı)
    const movementSql = readModel.buildListStockMovementsSql({
      tenantId: perfTenant,
      warehouseId: perfWarehouse,
      productId: targetProduct,
      cursor: {
        occurredAt: '2026-01-01T14:00:00.000Z',
        id: 'mov-perf-0050000',
      },
      limit: 50,
    });
    const movementPlanRows = await prisma.$queryRaw<
      Array<{ 'QUERY PLAN': string }>
    >(Prisma.sql`EXPLAIN ${movementSql}`);
    const movementPlan = movementPlanRows
      .map((r) => r['QUERY PLAN'])
      .join('\n');

    expect(movementPlan).toContain('idx_stock_movements_lookup');
    expect(movementPlan).not.toContain('Seq Scan on stock_movements');

    // 3. EXPLAIN kontrolü — ListStockBalances (`pk_stock_balances` veya `idx_stock_balances_warehouse` kullanılmalı)
    const balanceSql = readModel.buildListStockBalancesSql({
      tenantId: perfTenant,
      warehouseId: perfWarehouse,
      cursor: {
        warehouseId: perfWarehouse,
        productId: 'prod-perf-500',
      },
      limit: 50,
    });
    const balancePlanRows = await prisma.$queryRaw<
      Array<{ 'QUERY PLAN': string }>
    >(Prisma.sql`EXPLAIN ${balanceSql}`);
    const balancePlan = balancePlanRows.map((r) => r['QUERY PLAN']).join('\n');

    expect(balancePlan).toMatch(
      /pk_stock_balances|idx_stock_balances_warehouse/,
    );
    expect(balancePlan).not.toContain('Seq Scan on stock_balances');

    // 4. 100.000 hareket içinde cursor ile derin sayfa okuma süresi makul (< 250ms) olmalı
    const perfCtx = new FakeCurrentTenant(perfTenant, 'user-perf', [
      InventoryPermissions.STOCK_READ,
    ]);
    const listMovements = new ListStockMovementsHandler(readModel, perfCtx);

    const firstPage = await listMovements.execute({
      warehouseId: perfWarehouse,
      productId: targetProduct,
      limit: 50,
    });
    expect(firstPage.isSuccess).toBe(true);
    expect(firstPage.value.items).toHaveLength(50);
    expect(firstPage.value.hasMore).toBe(true);

    const startMs = performance.now();
    const secondPage = await listMovements.execute({
      warehouseId: perfWarehouse,
      productId: targetProduct,
      cursor: firstPage.value.nextCursor!,
      limit: 50,
    });
    const elapsedMs = performance.now() - startMs;

    expect(secondPage.isSuccess).toBe(true);
    expect(secondPage.value.items).toHaveLength(50);
    expect(elapsedMs).toBeLessThan(250);
  }, 90_000);
});
