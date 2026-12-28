import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import {
  PostgreSqlContainer,
  type StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ProblemDetailsSchema } from '@keyzone/contracts';
import { AppModule } from '../src/app.module.js';
import {
  PROBLEM_JSON_CONTENT_TYPE,
  configureHttpApp,
  signAccessToken,
} from '../src/shared/http/index.js';
import { PRISMA_CLIENT } from '../src/shared/infrastructure/prisma/prisma-database.module.js';
import { InventoryPermissions } from '../src/modules/inventory/application/ports/current-tenant.port.js';

/**
 * Step 14.5 — Inventory Presentation HTTP API / E2E Testleri (Supertest + Testcontainers PostgreSQL)
 *
 * Doğrulanan Kapsam (MODULE_inventory §13 Step 14):
 * 1. Yetki (401 kimliksiz / geçersiz token, 403 eksik izin) ve RFC 7807 `application/problem+json` hata formatı.
 * 2. Doğrulama (400 / 422): Paylaşılan `@keyzone/contracts` Zod şemalarıyla float reddi, query whitelist, `Idempotency-Key` sınırları.
 * 3. Başarılı uçtan uca akış: Depo -> Giriş (`Idempotency-Key` tekrar oynatma dahil) -> Çıkış -> Transfer -> Düzeltme -> Ters Kayıt -> Cursor'lı sorgular.
 * 4. Entity sızıntısı olmaması (`version`, `tenantId` yanıtta yok) ve tüm miktarların JSON'da `string` dönmesi.
 * 5. OpenAPI v3 (`/api/docs-json`) üretimi.
 * 6. HTTP + PostgreSQL RLS (`NOBYPASSRLS` uygulama rolü) altında tam tenant izolasyonu.
 */
describe('Inventory HTTP API E2E (Supertest + Testcontainers PostgreSQL)', () => {
  let container: StartedPostgreSqlContainer;
  let adminPool: Pool;
  let appRlsPool: Pool;
  let appPrisma: PrismaClient;
  let app: INestApplication<App>;

  const tenantA = 'tenant-http-alpha';
  const tenantB = 'tenant-http-beta';

  const allInventoryPermissions = Object.values(InventoryPermissions);

  const tokenTenantAFull = signAccessToken({
    sub: 'user-alpha-admin',
    tenantId: tenantA,
    permissions: allInventoryPermissions,
  });

  const tokenTenantAReadOnly = signAccessToken({
    sub: 'user-alpha-viewer',
    tenantId: tenantA,
    permissions: [InventoryPermissions.STOCK_READ],
  });

  const tokenTenantBFull = signAccessToken({
    sub: 'user-beta-admin',
    tenantId: tenantB,
    permissions: allInventoryPermissions,
  });

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:16-alpine')
      .withDatabase('keyzone_http_e2e_test')
      .withUsername('postgres')
      .withPassword('postgres')
      .start();

    adminPool = new Pool({
      connectionString: container.getConnectionUri(),
      max: 5,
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

    // HTTP uygulaması gerçek üretimdeki gibi NOSUPERUSER NOBYPASSRLS rolüyle bağlanır
    await adminPool.query(`
      CREATE ROLE app_http_user LOGIN PASSWORD 'app_http_secret' NOSUPERUSER NOBYPASSRLS;
      GRANT USAGE ON SCHEMA inventory, public TO app_http_user;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA inventory TO app_http_user;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_http_user;
    `);

    const appUri = new URL(container.getConnectionUri());
    appUri.username = 'app_http_user';
    appUri.password = 'app_http_secret';

    appRlsPool = new Pool({
      connectionString: appUri.toString(),
      max: 10,
    });
    appPrisma = new PrismaClient({ adapter: new PrismaPg(appRlsPool) });

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PRISMA_CLIENT)
      .useValue(appPrisma)
      .compile();

    app = moduleRef.createNestApplication();
    configureHttpApp(app);
    await app.init();
  }, 120_000);

  afterAll(async () => {
    if (app) await app.close();
    if (appPrisma) await appPrisma.$disconnect();
    if (appRlsPool) await appRlsPool.end();
    if (adminPool) await adminPool.end();
    if (container) await container.stop();
  }, 60_000);

  it('should enforce 401 and 403 authorization rules with RFC 7807 problem+json responses', async () => {
    // 1. Token olmadan istek -> 401 problem+json + X-Trace-Id eşleşmesi
    const unauthRes = await request(app.getHttpServer())
      .get('/api/v1/stock-balances')
      .set('X-Trace-Id', 'trace-unauth-001')
      .expect(401);

    expect(unauthRes.headers['content-type']).toContain(
      PROBLEM_JSON_CONTENT_TYPE,
    );
    expect(ProblemDetailsSchema.safeParse(unauthRes.body).success).toBe(true);
    expect(unauthRes.body.code).toBe('AUTHENTICATION_REQUIRED');
    expect(unauthRes.body.traceId).toBe('trace-unauth-001');

    // 2. Bozuk imzalı token -> 401 INVALID_ACCESS_TOKEN
    const invalidTokenRes = await request(app.getHttpServer())
      .get('/api/v1/stock-balances')
      .set('Authorization', 'Bearer invalid.jwt.token')
      .expect(401);

    expect(ProblemDetailsSchema.safeParse(invalidTokenRes.body).success).toBe(
      true,
    );
    expect(invalidTokenRes.body.code).toBe('INVALID_ACCESS_TOKEN');

    // 3. Yalnızca okuma yetkili kullanıcı yazma ucuna erişemez -> 403 INSUFFICIENT_PERMISSION
    const forbiddenRes = await request(app.getHttpServer())
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tokenTenantAReadOnly}`)
      .send({ code: 'WH-FORBID', name: 'Yetkisiz Depo' })
      .expect(403);

    expect(forbiddenRes.headers['content-type']).toContain(
      PROBLEM_JSON_CONTENT_TYPE,
    );
    expect(ProblemDetailsSchema.safeParse(forbiddenRes.body).success).toBe(
      true,
    );
    expect(forbiddenRes.body.code).toBe('INSUFFICIENT_PERMISSION');
  });

  it('should reject invalid payloads and query parameters with 400/422 problem+json (no float numbers allowed)', async () => {
    // 1. Miktar alanına string yerine float number (10.5) gönderilmesi -> 422 VALIDATION_ERROR
    const floatRes = await request(app.getHttpServer())
      .post('/api/v1/stock-movements/receipts')
      .set('Authorization', `Bearer ${tokenTenantAFull}`)
      .send({
        warehouseId: 'wh-any',
        productId: 'prod-any',
        quantity: 10.5,
        unit: 'ADET',
      })
      .expect(422);

    expect(floatRes.headers['content-type']).toContain(
      PROBLEM_JSON_CONTENT_TYPE,
    );
    expect(ProblemDetailsSchema.safeParse(floatRes.body).success).toBe(true);
    expect(floatRes.body.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(floatRes.body.errors)).toBe(true);

    // 2. Whitelist dışı hareket tipi filtresi -> 422 VALIDATION_ERROR
    const badQueryRes = await request(app.getHttpServer())
      .get('/api/v1/stock-movements?type=NOT_ALLOWED')
      .set('Authorization', `Bearer ${tokenTenantAFull}`)
      .expect(422);

    expect(ProblemDetailsSchema.safeParse(badQueryRes.body).success).toBe(true);
    expect(badQueryRes.body.code).toBe('VALIDATION_ERROR');

    // 3. Bozuk JSON gövdesi -> 400 BAD_REQUEST problem+json
    const malformedJsonRes = await request(app.getHttpServer())
      .post('/api/v1/stock-movements/receipts')
      .set('Authorization', `Bearer ${tokenTenantAFull}`)
      .set('Content-Type', 'application/json')
      .send('{"warehouseId": "wh-any", broken_json}')
      .expect(400);

    expect(malformedJsonRes.headers['content-type']).toContain(
      PROBLEM_JSON_CONTENT_TYPE,
    );
    expect(ProblemDetailsSchema.safeParse(malformedJsonRes.body).success).toBe(
      true,
    );
    expect(malformedJsonRes.body.code).toBe('BAD_REQUEST');
  });

  it('should execute full inventory HTTP workflow, honor Idempotency-Key, keep quantities as string, and never leak internal entity fields', async () => {
    // 1. İki depo oluştur (WH-IST ve WH-ANK)
    const whIstRes = await request(app.getHttpServer())
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tokenTenantAFull}`)
      .send({ code: 'wh-ist', name: 'İstanbul Depo', allowNegativeStock: false })
      .expect(201);

    expect(whIstRes.body).toMatchObject({
      code: 'WH-IST',
      name: 'İstanbul Depo',
      isActive: true,
      allowNegativeStock: false,
    });
    // İç entity alanları (tenantId, version, _domainEvents) dışarı sızmamalı
    expect(whIstRes.body).not.toHaveProperty('tenantId');
    expect(whIstRes.body).not.toHaveProperty('version');
    expect(whIstRes.body).not.toHaveProperty('_domainEvents');

    const whAnkRes = await request(app.getHttpServer())
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tokenTenantAFull}`)
      .send({ code: 'WH-ANK', name: 'Ankara Depo' })
      .expect(201);

    const whIstId = whIstRes.body.id as string;
    const whAnkId = whAnkRes.body.id as string;

    // Aynı depo koduyla tekrar oluşturma -> 409 WAREHOUSE_CODE_ALREADY_EXISTS
    const dupWhRes = await request(app.getHttpServer())
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tokenTenantAFull}`)
      .send({ code: 'WH-IST', name: 'Tekrar Depo' })
      .expect(409);
    expect(dupWhRes.body.code).toBe('WAREHOUSE_CODE_ALREADY_EXISTS');

    // 2. Stok girişi + Idempotency-Key tekrar denemesi
    const receive1 = await request(app.getHttpServer())
      .post('/api/v1/stock-movements/receipts')
      .set('Authorization', `Bearer ${tokenTenantAFull}`)
      .set('Idempotency-Key', 'idem-http-rcv-001')
      .send({
        warehouseId: whIstId,
        productId: 'prod-steel-coil',
        quantity: '100.5',
        unit: 'KG',
        note: 'İlk parti giriş',
      })
      .expect(201);

    expect(receive1.body.idempotentReplay).toBe(false);
    expect(receive1.body.quantity).toBe('100.5');
    expect(typeof receive1.body.onHandAfter).toBe('string');
    expect(receive1.body.onHandAfter).toBe('100.5');

    const receiveReplay = await request(app.getHttpServer())
      .post('/api/v1/stock-movements/receipts')
      .set('Authorization', `Bearer ${tokenTenantAFull}`)
      .set('Idempotency-Key', 'idem-http-rcv-001')
      .send({
        warehouseId: whIstId,
        productId: 'prod-steel-coil',
        quantity: '100.5',
        unit: 'KG',
      })
      .expect(201);

    expect(receiveReplay.body.idempotentReplay).toBe(true);
    expect(receiveReplay.body.movementId).toBe(receive1.body.movementId);
    expect(receiveReplay.body.onHandAfter).toBe('100.5');

    // 3. Stok çıkışı (-20.25 -> 80.25) ve yetersiz stok reddi (409)
    const issueRes = await request(app.getHttpServer())
      .post('/api/v1/stock-movements/issues')
      .set('Authorization', `Bearer ${tokenTenantAFull}`)
      .send({
        warehouseId: whIstId,
        productId: 'prod-steel-coil',
        quantity: '20.25',
        unit: 'KG',
      })
      .expect(201);
    expect(issueRes.body.onHandAfter).toBe('80.25');

    const overIssueRes = await request(app.getHttpServer())
      .post('/api/v1/stock-movements/issues')
      .set('Authorization', `Bearer ${tokenTenantAFull}`)
      .send({
        warehouseId: whIstId,
        productId: 'prod-steel-coil',
        quantity: '999',
        unit: 'KG',
      })
      .expect(409);
    expect(overIssueRes.body.code).toBe('INSUFFICIENT_STOCK');

    // 4. Depolar arası transfer (WH-IST -> WH-ANK, 30.25 KG -> WH-IST: 50, WH-ANK: 30.25)
    const transferRes = await request(app.getHttpServer())
      .post('/api/v1/stock-movements/transfers')
      .set('Authorization', `Bearer ${tokenTenantAFull}`)
      .send({
        fromWarehouseId: whIstId,
        toWarehouseId: whAnkId,
        productId: 'prod-steel-coil',
        quantity: '30.25',
        unit: 'KG',
      })
      .expect(201);
    expect(transferRes.body.fromOnHandAfter).toBe('50');
    expect(transferRes.body.toOnHandAfter).toBe('30.25');

    // 5. Sayım düzeltmesi (+5 -> 55) ve hemen ardından ters kayıtla iptali (-5 -> 50)
    const adjustRes = await request(app.getHttpServer())
      .post('/api/v1/stock-movements/adjustments')
      .set('Authorization', `Bearer ${tokenTenantAFull}`)
      .send({
        warehouseId: whIstId,
        productId: 'prod-steel-coil',
        direction: 'IN',
        quantity: '5',
        unit: 'KG',
        reason: 'Yanlış sayım girişi',
      })
      .expect(201);
    expect(adjustRes.body.onHandAfter).toBe('55');

    const reversalRes = await request(app.getHttpServer())
      .post(`/api/v1/stock-movements/${adjustRes.body.movementId}/reversals`)
      .set('Authorization', `Bearer ${tokenTenantAFull}`)
      .send({ reason: 'Sayım fişi iptal edildi' })
      .expect(201);
    expect(reversalRes.body.onHandAfter).toBe('50');

    // 6. Bakiye ve hareket geçmişi sorguları (cursor pagination dahil)
    const balanceRes = await request(app.getHttpServer())
      .get(`/api/v1/stock-balances/${whIstId}/prod-steel-coil`)
      .set('Authorization', `Bearer ${tokenTenantAReadOnly}`)
      .expect(200);

    expect(balanceRes.body).toMatchObject({
      warehouseId: whIstId,
      warehouseCode: 'WH-IST',
      productId: 'prod-steel-coil',
      unit: 'KG',
      onHand: '50',
      reserved: '0',
      available: '50',
    });
    expect(balanceRes.body).not.toHaveProperty('tenantId');
    expect(balanceRes.body).not.toHaveProperty('version');

    const historyPage1 = await request(app.getHttpServer())
      .get('/api/v1/stock-movements/products/prod-steel-coil?limit=3')
      .set('Authorization', `Bearer ${tokenTenantAReadOnly}`)
      .expect(200);

    expect(historyPage1.body.items).toHaveLength(3);
    expect(historyPage1.body.hasMore).toBe(true);
    expect(typeof historyPage1.body.nextCursor).toBe('string');

    const historyPage2 = await request(app.getHttpServer())
      .get(
        `/api/v1/stock-movements/products/prod-steel-coil?limit=3&cursor=${encodeURIComponent(historyPage1.body.nextCursor)}`,
      )
      .set('Authorization', `Bearer ${tokenTenantAReadOnly}`)
      .expect(200);

    expect(historyPage2.body.items).toHaveLength(3);
    expect(historyPage2.body.hasMore).toBe(false);
  });

  it('should isolate tenants strictly over HTTP so Tenant B cannot see or mutate Tenant A resources', async () => {
    // Tenant A'nın mevcut bakiyelerini al
    const listARes = await request(app.getHttpServer())
      .get('/api/v1/stock-balances')
      .set('Authorization', `Bearer ${tokenTenantAReadOnly}`)
      .expect(200);
    expect(listARes.body.items.length).toBeGreaterThanOrEqual(2);
    const tenantAWarehouseId = listARes.body.items[0].warehouseId as string;

    // 1. Tenant B kendi listesinde Tenant A'nın hiçbir bakiyesini veya hareketini görmemeli
    const listBBalances = await request(app.getHttpServer())
      .get('/api/v1/stock-balances')
      .set('Authorization', `Bearer ${tokenTenantBFull}`)
      .expect(200);
    expect(listBBalances.body.items).toHaveLength(0);

    const listBMovements = await request(app.getHttpServer())
      .get('/api/v1/stock-movements')
      .set('Authorization', `Bearer ${tokenTenantBFull}`)
      .expect(200);
    expect(listBMovements.body.items).toHaveLength(0);

    // 2. Tenant B, Tenant A'nın warehouseId değerini bilse dahi tekil bakiye okuyamamalı (404)
    await request(app.getHttpServer())
      .get(`/api/v1/stock-balances/${tenantAWarehouseId}/prod-steel-coil`)
      .set('Authorization', `Bearer ${tokenTenantBFull}`)
      .expect(404);

    // 3. Tenant B, Tenant A'nın deposundan stok çıkışı yapamamalı (404 WAREHOUSE_NOT_FOUND)
    const crossIssue = await request(app.getHttpServer())
      .post('/api/v1/stock-movements/issues')
      .set('Authorization', `Bearer ${tokenTenantBFull}`)
      .send({
        warehouseId: tenantAWarehouseId,
        productId: 'prod-steel-coil',
        quantity: '1',
        unit: 'KG',
      })
      .expect(404);
    expect(crossIssue.body.code).toBe('WAREHOUSE_NOT_FOUND');
  });

  it('should serve generated OpenAPI v3 JSON specification at /api/docs-json', async () => {
    const docsRes = await request(app.getHttpServer())
      .get('/api/docs-json')
      .expect(200);

    expect(docsRes.body.openapi).toMatch(/^3\./);
    expect(docsRes.body.paths['/api/v1/warehouses']).toBeDefined();
    expect(
      docsRes.body.paths['/api/v1/stock-movements/receipts'],
    ).toBeDefined();
  });
});
