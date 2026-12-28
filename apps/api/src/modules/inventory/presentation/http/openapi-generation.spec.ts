import { describe, it, expect } from 'vitest';
import { Test } from '@nestjs/testing';
import { AppModule } from '../../../../app.module.js';
import { configureHttpApp } from '../../../../shared/http/index.js';
import { PRISMA_CLIENT } from '../../../../shared/infrastructure/prisma/prisma-database.module.js';

describe('OpenAPI v3 Document Generation & InventoryModule DI Wiring', () => {
  it('should assemble AppModule, mount /api/v1 inventory routes, and generate OpenAPI v3 spec', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PRISMA_CLIENT)
      .useValue({ $disconnect: async () => undefined })
      .compile();

    const app = moduleRef.createNestApplication();
    const document = configureHttpApp(app);
    await app.init();

    try {
      expect(document.openapi).toMatch(/^3\./);
      expect(document.info.title).toBe('Keyzone ERP API');
      expect(document.components?.securitySchemes?.['bearer']).toBeDefined();

      const paths = Object.keys(document.paths);
      expect(paths).toContain('/api/v1/warehouses');
      expect(paths).toContain('/api/v1/stock-balances');
      expect(paths).toContain(
        '/api/v1/stock-balances/{warehouseId}/{productId}',
      );
      expect(paths).toContain('/api/v1/stock-movements');
      expect(paths).toContain('/api/v1/stock-movements/products/{productId}');
      expect(paths).toContain('/api/v1/stock-movements/receipts');
      expect(paths).toContain('/api/v1/stock-movements/issues');
      expect(paths).toContain('/api/v1/stock-movements/transfers');
      expect(paths).toContain('/api/v1/stock-movements/adjustments');
      expect(paths).toContain(
        '/api/v1/stock-movements/{movementId}/reversals',
      );

      // Idempotency-Key header parametresinin OpenAPI şemasında yer aldığını doğrula
      const receiptParams =
        document.paths['/api/v1/stock-movements/receipts']?.post?.parameters ??
        [];
      const hasIdempotencyHeader = receiptParams.some(
        (p) =>
          'name' in p &&
          p.name === 'Idempotency-Key' &&
          p.in === 'header',
      );
      expect(hasIdempotencyHeader).toBe(true);
    } finally {
      await app.close();
    }
  });
});
