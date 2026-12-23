import { describe, it, expect } from 'vitest';
import { CreateWarehouseRequestSchema } from '@keyzone/contracts';
import {
  ProblemDetailsExceptionFilter,
  ProblemHttpException,
  ZodValidationPipe,
  signAccessToken,
  verifyAccessToken,
} from '../../../../shared/http/index.js';
import {
  FutureMovementDateError,
  InsufficientPermissionError,
  InsufficientStockError,
  MovementAlreadyReversedError,
  UnitMismatchError,
  WarehouseCodeAlreadyExistsError,
  WarehouseNotFoundError,
} from '../../domain/errors/index.js';
import { mapInventoryDomainErrorToProblem } from './inventory-error.mapper.js';

describe('Presentation HTTP Layer — Auth JWT, Zod Pipe, RFC 7807 Filter & Error Mapper', () => {
  it('should sign and verify HS256 access tokens and reject tampered or expired tokens', () => {
    const token = signAccessToken(
      {
        sub: 'user-42',
        tenantId: 'tenant-alpha',
        permissions: ['inventory.stock.read', 'inventory.stock.receive'],
      },
      'super-secret-test-key-1234',
    );

    const verified = verifyAccessToken(token, 'super-secret-test-key-1234');
    expect(verified).toEqual({
      tenantId: 'tenant-alpha',
      userId: 'user-42',
      permissions: ['inventory.stock.read', 'inventory.stock.receive'],
    });

    // Yanlış gizli anahtarla doğrulama reddedilmeli
    expect(verifyAccessToken(token, 'wrong-secret-key-0000')).toBeNull();

    // Süresi dolmuş token reddedilmeli
    const expired = signAccessToken(
      {
        sub: 'user-42',
        tenantId: 'tenant-alpha',
        permissions: [],
        exp: Math.floor(Date.now() / 1000) - 10,
      },
      'super-secret-test-key-1234',
    );
    expect(verifyAccessToken(expired, 'super-secret-test-key-1234')).toBeNull();
  });

  it('should throw 400 on non-object body and 422 with field details on Zod schema failure', () => {
    const pipe = new ZodValidationPipe(CreateWarehouseRequestSchema);

    expect(() =>
      pipe.transform(null, { type: 'body', metatype: Object, data: undefined }),
    ).toThrowError(ProblemHttpException);

    try {
      pipe.transform(
        { code: 'A', name: '' },
        { type: 'body', metatype: Object, data: undefined },
      );
      expect.unreachable('Should have thrown ProblemHttpException');
    } catch (err) {
      expect(err).toBeInstanceOf(ProblemHttpException);
      const problemErr = err as ProblemHttpException;
      expect(problemErr.getStatus()).toBe(422);
      expect(problemErr.code).toBe('VALIDATION_ERROR');
      expect(problemErr.errors?.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('should map inventory DomainErrors to accurate HTTP statuses and problem codes', () => {
    expect(
      mapInventoryDomainErrorToProblem(
        new InsufficientPermissionError('inventory.stock.issue'),
      ).getStatus(),
    ).toBe(403);

    expect(
      mapInventoryDomainErrorToProblem(
        new WarehouseNotFoundError('wh-404'),
      ).getStatus(),
    ).toBe(404);

    const dup = mapInventoryDomainErrorToProblem(
      new WarehouseCodeAlreadyExistsError('t-1', 'WH-01'),
    );
    expect(dup.getStatus()).toBe(409);
    expect(dup.code).toBe('WAREHOUSE_CODE_ALREADY_EXISTS');

    expect(
      mapInventoryDomainErrorToProblem(
        new InsufficientStockError('wh-1', 'p-1', '50 ADET', '10 ADET'),
      ).getStatus(),
    ).toBe(409);

    expect(
      mapInventoryDomainErrorToProblem(
        new MovementAlreadyReversedError('mov-1'),
      ).getStatus(),
    ).toBe(409);

    expect(
      mapInventoryDomainErrorToProblem(
        new UnitMismatchError('KG', 'ADET'),
      ).getStatus(),
    ).toBe(422);

    expect(
      mapInventoryDomainErrorToProblem(
        new FutureMovementDateError(
          new Date('2027-01-01T00:00:00Z'),
          new Date('2026-12-22T00:00:00Z'),
        ),
      ).getStatus(),
    ).toBe(422);
  });

  it('should format unexpected errors into safe 500 RFC 7807 ProblemDetails without leaking internals', () => {
    const filter = new ProblemDetailsExceptionFilter();
    const problem = filter.toProblemDetails(
      new Error('SELECT * FROM secret_table failed with password xyz'),
      'trace-abc-999',
    );

    expect(problem).toEqual({
      type: 'https://keyzone.erp/problems/internal-server-error',
      title: 'Internal Server Error',
      status: 500,
      detail: 'An unexpected error occurred while processing the request.',
      code: 'INTERNAL_SERVER_ERROR',
      traceId: 'trace-abc-999',
    });
  });
});
