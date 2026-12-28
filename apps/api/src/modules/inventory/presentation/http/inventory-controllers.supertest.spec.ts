import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { ProblemDetailsSchema } from '@keyzone/contracts';
import { AppModule } from '../../../../app.module.js';
import {
  PROBLEM_JSON_CONTENT_TYPE,
  configureHttpApp,
  signAccessToken,
} from '../../../../shared/http/index.js';
import { PRISMA_CLIENT } from '../../../../shared/infrastructure/prisma/prisma-database.module.js';
import { INVENTORY_TOKENS } from '../../inventory.module.js';
import { InventoryPermissions } from '../../application/ports/current-tenant.port.js';
import type {
  FindStockBalanceParams,
  InventoryReadModelPort,
  ListStockBalancesParams,
  ListStockMovementsParams,
  ListWarehousesParams,
  StockBalanceReadDto,
  StockMovementReadDto,
  StockMovementTypeDto,
  WarehouseReadDto,
} from '../../application/ports/inventory-read-model.port.js';
import { encodeCursor } from '../../application/queries/pagination-cursor.util.js';
import { InMemoryWarehouseRepository } from '../../application/testing/in-memory-warehouse.repository.js';
import { InMemoryStockRepository } from '../../application/testing/in-memory-stock.repository.js';
import { InMemoryReservationRepository } from '../../application/testing/in-memory-reservation.repository.js';
import { SyncUnitOfWork } from '../../application/testing/sync-unit-of-work.js';

/**
 * In-memory Read Model Adapter backed directly by InMemoryWarehouseRepository + InMemoryStockRepository
 * so Supertest HTTP tests verify the entire HTTP presentation pipeline without requiring Docker.
 */
class LiveInMemoryReadModel implements InventoryReadModelPort {
  constructor(
    private readonly warehouseRepo: InMemoryWarehouseRepository,
    private readonly stockRepo: InMemoryStockRepository,
  ) {}

  public async listWarehouses(
    params: ListWarehousesParams,
  ): Promise<readonly WarehouseReadDto[]> {
    return this.warehouseRepo
      .getAll()
      .filter(
        (w) =>
          w.tenantId === params.tenantId &&
          (!params.onlyActive || w.isActive),
      )
      .sort((a, b) => a.code.value.localeCompare(b.code.value))
      .map((w) => ({
        id: w.id,
        code: w.code.value,
        name: w.name,
        isActive: w.isActive,
        allowNegativeStock: w.allowNegativeStock,
      }));
  }

  public async findStockBalance(
    params: FindStockBalanceParams,
  ): Promise<StockBalanceReadDto | null> {
    const bal = await this.stockRepo.findBalance(
      params.tenantId,
      params.warehouseId,
      params.productId,
    );
    if (!bal) return null;
    const wh = await this.warehouseRepo.findById(
      params.tenantId,
      params.warehouseId,
    );
    return {
      warehouseId: bal.warehouseId,
      warehouseCode: wh?.code.value ?? null,
      warehouseName: wh?.name ?? null,
      productId: bal.productId,
      unit: bal.unit,
      onHand: bal.onHand.toString(),
      reserved: bal.reserved.toString(),
      available: bal.availableAmount.toString(),
      updatedAt: new Date('2026-12-28T10:00:00.000Z'),
    };
  }

  public async listStockBalances(params: ListStockBalancesParams) {
    const all = this.stockRepo
      .getAllBalances()
      .filter((b) => {
        if (b.tenantId !== params.tenantId) return false;
        if (params.warehouseId && b.warehouseId !== params.warehouseId) {
          return false;
        }
        if (params.productId && b.productId !== params.productId) return false;
        if (params.onlyPositive && b.onHand.lte(0)) return false;
        if (params.cursor) {
          const after =
            b.warehouseId > params.cursor.warehouseId ||
            (b.warehouseId === params.cursor.warehouseId &&
              b.productId > params.cursor.productId);
          if (!after) return false;
        }
        return true;
      })
      .sort((a, b) =>
        a.warehouseId !== b.warehouseId
          ? a.warehouseId.localeCompare(b.warehouseId)
          : a.productId.localeCompare(b.productId),
      );

    const hasMore = all.length > params.limit;
    const sliced = hasMore ? all.slice(0, params.limit) : all;
    const items: StockBalanceReadDto[] = [];
    for (const b of sliced) {
      const wh = await this.warehouseRepo.findById(
        params.tenantId,
        b.warehouseId,
      );
      items.push({
        warehouseId: b.warehouseId,
        warehouseCode: wh?.code.value ?? null,
        warehouseName: wh?.name ?? null,
        productId: b.productId,
        unit: b.unit,
        onHand: b.onHand.toString(),
        reserved: b.reserved.toString(),
        available: b.availableAmount.toString(),
        updatedAt: new Date('2026-12-28T10:00:00.000Z'),
      });
    }
    const last = items.at(-1);
    return {
      items,
      hasMore,
      nextCursor:
        hasMore && last
          ? encodeCursor({
              warehouseId: last.warehouseId,
              productId: last.productId,
            })
          : null,
    };
  }

  public async listStockMovements(params: ListStockMovementsParams) {
    const cursorTime = params.cursor
      ? new Date(params.cursor.occurredAt).getTime()
      : undefined;

    const all = this.stockRepo
      .getAllMovements()
      .filter((m) => {
        if (m.tenantId !== params.tenantId) return false;
        if (params.warehouseId && m.warehouseId !== params.warehouseId) {
          return false;
        }
        if (params.productId && m.productId !== params.productId) return false;
        if (params.type && m.type !== params.type) return false;
        if (
          params.fromOccurredAt &&
          m.occurredAt.getTime() < params.fromOccurredAt.getTime()
        ) {
          return false;
        }
        if (
          params.toOccurredAt &&
          m.occurredAt.getTime() > params.toOccurredAt.getTime()
        ) {
          return false;
        }
        if (params.cursor && cursorTime !== undefined) {
          const mt = m.occurredAt.getTime();
          const before =
            mt < cursorTime || (mt === cursorTime && m.id < params.cursor.id);
          if (!before) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const diff = b.occurredAt.getTime() - a.occurredAt.getTime();
        return diff !== 0 ? diff : b.id.localeCompare(a.id);
      });

    const hasMore = all.length > params.limit;
    const sliced = hasMore ? all.slice(0, params.limit) : all;
    const items: StockMovementReadDto[] = sliced.map((m) => ({
      id: m.id,
      type: m.type as StockMovementTypeDto,
      direction: m.direction,
      warehouseId: m.warehouseId,
      productId: m.productId,
      quantity: m.quantity.amount.toString(),
      unit: m.quantity.unit,
      occurredAt: m.occurredAt,
      referenceType: m.reference?.type ?? null,
      referenceId: m.reference?.id ?? null,
      reversesMovementId: m.reversesMovementId ?? null,
      createdBy: m.createdBy,
      note: m.note ?? null,
      createdAt: m.occurredAt,
    }));
    const last = items.at(-1);
    return {
      items,
      hasMore,
      nextCursor:
        hasMore && last
          ? encodeCursor({
              occurredAt: last.occurredAt.toISOString(),
              id: last.id,
            })
          : null,
    };
  }
}

describe('Inventory Presentation Controllers — Supertest HTTP Verification', () => {
  let app: INestApplication<App>;

  const tenantA = 'tenant-supertest-alpha';
  const tenantB = 'tenant-supertest-beta';
  const allPermissions = Object.values(InventoryPermissions);

  const tokenAFull = signAccessToken({
    sub: 'user-a-admin',
    tenantId: tenantA,
    permissions: allPermissions,
  });
  const tokenAReadOnly = signAccessToken({
    sub: 'user-a-viewer',
    tenantId: tenantA,
    permissions: [InventoryPermissions.STOCK_READ],
  });
  const tokenBFull = signAccessToken({
    sub: 'user-b-admin',
    tenantId: tenantB,
    permissions: allPermissions,
  });

  beforeAll(async () => {
    const warehouseRepo = new InMemoryWarehouseRepository();
    const stockRepo = new InMemoryStockRepository();
    const readModel = new LiveInMemoryReadModel(warehouseRepo, stockRepo);

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PRISMA_CLIENT)
      .useValue({ $disconnect: async () => undefined })
      .overrideProvider(INVENTORY_TOKENS.WAREHOUSE_REPO)
      .useValue(warehouseRepo)
      .overrideProvider(INVENTORY_TOKENS.STOCK_REPO)
      .useValue(stockRepo)
      .overrideProvider(INVENTORY_TOKENS.RESERVATION_REPO)
      .useValue(new InMemoryReservationRepository())
      .overrideProvider(INVENTORY_TOKENS.READ_MODEL)
      .useValue(readModel)
      .overrideProvider(INVENTORY_TOKENS.UNIT_OF_WORK)
      .useValue(new SyncUnitOfWork())
      .compile();

    app = moduleRef.createNestApplication();
    configureHttpApp(app);
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('should enforce 401 and 403 with RFC 7807 problem+json format', async () => {
    const unauth = await request(app.getHttpServer())
      .get('/api/v1/stock-balances')
      .set('X-Trace-Id', 'trace-401-test')
      .expect(401);

    expect(unauth.headers['content-type']).toContain(PROBLEM_JSON_CONTENT_TYPE);
    expect(ProblemDetailsSchema.safeParse(unauth.body).success).toBe(true);
    expect(unauth.body.traceId).toBe('trace-401-test');

    const forbidden = await request(app.getHttpServer())
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tokenAReadOnly}`)
      .send({ code: 'WH-NOPE', name: 'Yetkisiz' })
      .expect(403);

    expect(forbidden.headers['content-type']).toContain(
      PROBLEM_JSON_CONTENT_TYPE,
    );
    expect(ProblemDetailsSchema.safeParse(forbidden.body).success).toBe(true);
    expect(forbidden.body.code).toBe('INSUFFICIENT_PERMISSION');
  });

  it('should reject invalid inputs with 400/422 problem+json', async () => {
    const floatQty = await request(app.getHttpServer())
      .post('/api/v1/stock-movements/receipts')
      .set('Authorization', `Bearer ${tokenAFull}`)
      .send({
        warehouseId: 'wh-1',
        productId: 'prod-1',
        quantity: 12.5,
        unit: 'ADET',
      })
      .expect(422);

    expect(ProblemDetailsSchema.safeParse(floatQty.body).success).toBe(true);
    expect(floatQty.body.code).toBe('VALIDATION_ERROR');

    const malformedJson = await request(app.getHttpServer())
      .post('/api/v1/stock-movements/receipts')
      .set('Authorization', `Bearer ${tokenAFull}`)
      .set('Content-Type', 'application/json')
      .send('{"warehouseId": "wh-1", broken_json}')
      .expect(400);

    expect(malformedJson.headers['content-type']).toContain(
      PROBLEM_JSON_CONTENT_TYPE,
    );
    expect(ProblemDetailsSchema.safeParse(malformedJson.body).success).toBe(
      true,
    );
    expect(malformedJson.body.code).toBe('BAD_REQUEST');

    const tooLongIdem = await request(app.getHttpServer())
      .post('/api/v1/stock-movements/receipts')
      .set('Authorization', `Bearer ${tokenAFull}`)
      .set('Idempotency-Key', 'k'.repeat(260))
      .send({
        warehouseId: 'wh-1',
        productId: 'prod-1',
        quantity: '12.5',
        unit: 'ADET',
      })
      .expect(422);

    expect(ProblemDetailsSchema.safeParse(tooLongIdem.body).success).toBe(true);
    expect(tooLongIdem.body.code).toBe('INVALID_IDEMPOTENCY_KEY');
  });

  it('should execute HTTP workflow, support Idempotency-Key, isolate tenants, and expose OpenAPI', async () => {
    const wh1 = await request(app.getHttpServer())
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tokenAFull}`)
      .send({ code: 'wh-ist', name: 'İstanbul Depo' })
      .expect(201);

    expect(wh1.body).not.toHaveProperty('tenantId');
    expect(wh1.body).not.toHaveProperty('version');

    const wh2 = await request(app.getHttpServer())
      .post('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tokenAFull}`)
      .send({ code: 'WH-ANK', name: 'Ankara Depo' })
      .expect(201);

    const whListA = await request(app.getHttpServer())
      .get('/api/v1/warehouses?onlyActive=true')
      .set('Authorization', `Bearer ${tokenAFull}`)
      .expect(200);
    expect(whListA.body.items).toHaveLength(2);
    expect(whListA.body.items.map((w: { code: string }) => w.code)).toEqual([
      'WH-ANK',
      'WH-IST',
    ]);

    const whListB = await request(app.getHttpServer())
      .get('/api/v1/warehouses')
      .set('Authorization', `Bearer ${tokenBFull}`)
      .expect(200);
    expect(whListB.body.items).toHaveLength(0);

    const rcv1 = await request(app.getHttpServer())
      .post('/api/v1/stock-movements/receipts')
      .set('Authorization', `Bearer ${tokenAFull}`)
      .set('Idempotency-Key', 'idem-supertest-01')
      .send({
        warehouseId: wh1.body.id,
        productId: 'prod-bolt',
        quantity: '100.5',
        unit: 'ADET',
      })
      .expect(201);

    expect(rcv1.body.idempotentReplay).toBe(false);
    expect(rcv1.body.onHandAfter).toBe('100.5');

    const rcv2 = await request(app.getHttpServer())
      .post('/api/v1/stock-movements/receipts')
      .set('Authorization', `Bearer ${tokenAFull}`)
      .set('Idempotency-Key', 'idem-supertest-01')
      .send({
        warehouseId: wh1.body.id,
        productId: 'prod-bolt',
        quantity: '100.5',
        unit: 'ADET',
      })
      .expect(201);

    expect(rcv2.body.idempotentReplay).toBe(true);
    expect(rcv2.body.onHandAfter).toBe('100.5');

    await request(app.getHttpServer())
      .post('/api/v1/stock-movements/transfers')
      .set('Authorization', `Bearer ${tokenAFull}`)
      .send({
        fromWarehouseId: wh1.body.id,
        toWarehouseId: wh2.body.id,
        productId: 'prod-bolt',
        quantity: '20.5',
        unit: 'ADET',
      })
      .expect(201);

    const balRes = await request(app.getHttpServer())
      .get(`/api/v1/stock-balances/${wh1.body.id}/prod-bolt`)
      .set('Authorization', `Bearer ${tokenAReadOnly}`)
      .expect(200);
    expect(balRes.body.onHand).toBe('80');

    // Tenant B izolasyonu: Tenant A kaynağını göremez
    await request(app.getHttpServer())
      .get(`/api/v1/stock-balances/${wh1.body.id}/prod-bolt`)
      .set('Authorization', `Bearer ${tokenBFull}`)
      .expect(404);

    const docs = await request(app.getHttpServer())
      .get('/api/docs-json')
      .expect(200);
    expect(docs.body.openapi).toMatch(/^3\./);
  });
});
