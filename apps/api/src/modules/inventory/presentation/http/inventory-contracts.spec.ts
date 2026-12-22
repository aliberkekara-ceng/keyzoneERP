import { describe, it, expect } from 'vitest';
import {
  AdjustStockRequestSchema,
  CreateWarehouseRequestSchema,
  DecimalQuantityStringSchema,
  ListStockBalancesQuerySchema,
  ListStockMovementsQuerySchema,
  ProblemDetailsSchema,
  ReceiveStockRequestSchema,
} from '@keyzone/contracts';

describe('@keyzone/contracts — Inventory Shared Zod Schemas', () => {
  it('should accept valid positive decimal strings up to 4 fractional digits and reject float numbers', () => {
    expect(DecimalQuantityStringSchema.safeParse('100').success).toBe(true);
    expect(DecimalQuantityStringSchema.safeParse('0.125').success).toBe(true);
    expect(DecimalQuantityStringSchema.safeParse('25.7500').success).toBe(true);

    // JSON'da float/number gönderilmesi hassasiyet kaybı riski nedeniyle reddedilir (AGENTS.md §8)
    expect(DecimalQuantityStringSchema.safeParse(100.5).success).toBe(false);
    expect(DecimalQuantityStringSchema.safeParse('0').success).toBe(false);
    expect(DecimalQuantityStringSchema.safeParse('0.0000').success).toBe(false);
    expect(DecimalQuantityStringSchema.safeParse('-10').success).toBe(false);
    expect(DecimalQuantityStringSchema.safeParse('1.12345').success).toBe(
      false,
    );
  });

  it('should validate CreateWarehouseRequestSchema and apply default allowNegativeStock=false', () => {
    const parsed = CreateWarehouseRequestSchema.parse({
      code: ' WH-IST-01 ',
      name: ' İstanbul Merkez Depo ',
    });

    expect(parsed).toEqual({
      code: 'WH-IST-01',
      name: 'İstanbul Merkez Depo',
      allowNegativeStock: false,
    });

    expect(
      CreateWarehouseRequestSchema.safeParse({ code: 'X', name: '' }).success,
    ).toBe(false);
  });

  it('should validate ReceiveStockRequestSchema and AdjustStockRequestSchema', () => {
    const validReceive = ReceiveStockRequestSchema.safeParse({
      warehouseId: 'wh-01',
      productId: 'prod-01',
      quantity: '42.5',
      unit: 'KG',
      occurredAt: '2026-12-22T10:00:00.000Z',
    });
    expect(validReceive.success).toBe(true);

    const missingReason = AdjustStockRequestSchema.safeParse({
      warehouseId: 'wh-01',
      productId: 'prod-01',
      direction: 'OUT',
      quantity: '5',
      unit: 'ADET',
      reason: '   ',
    });
    expect(missingReason.success).toBe(false);
  });

  it('should coerce and whitelist query parameters for ListStockBalances and ListStockMovements', () => {
    const balancesQuery = ListStockBalancesQuerySchema.parse({
      warehouseId: 'wh-01',
      onlyPositive: 'true',
      limit: '25',
    });
    expect(balancesQuery.onlyPositive).toBe(true);
    expect(balancesQuery.limit).toBe(25);

    expect(
      ListStockMovementsQuerySchema.safeParse({ type: 'INVALID_TYPE' }).success,
    ).toBe(false);
    expect(
      ListStockMovementsQuerySchema.safeParse({ limit: '500' }).success,
    ).toBe(false);
  });

  it('should validate RFC 7807 ProblemDetailsSchema', () => {
    const problem = ProblemDetailsSchema.safeParse({
      type: 'https://keyzone.erp/problems/insufficient-stock',
      title: 'Insufficient Stock',
      status: 409,
      detail: 'Requested 50 ADET, available 10 ADET.',
      code: 'INSUFFICIENT_STOCK',
      traceId: 'trace-123',
    });
    expect(problem.success).toBe(true);
  });
});
