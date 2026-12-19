import { Result } from '../../../../shared/kernel/result.js';
import { InvalidArgumentError } from '../../domain/errors/index.js';
import type {
  StockBalanceCursorPayload,
  StockMovementCursorPayload,
} from '../ports/inventory-read-model.port.js';

export const DEFAULT_PAGE_LIMIT = 50;
export const MIN_PAGE_LIMIT = 1;
export const MAX_PAGE_LIMIT = 200;

export function resolvePageLimit(
  limit?: number,
): Result<number, InvalidArgumentError> {
  if (limit === undefined) {
    return Result.ok(DEFAULT_PAGE_LIMIT);
  }
  if (
    !Number.isInteger(limit) ||
    limit < MIN_PAGE_LIMIT ||
    limit > MAX_PAGE_LIMIT
  ) {
    return Result.fail(
      new InvalidArgumentError(
        `Page limit must be an integer between ${MIN_PAGE_LIMIT} and ${MAX_PAGE_LIMIT}.`,
      ),
    );
  }
  return Result.ok(limit);
}

export function encodeCursor(
  payload: StockBalanceCursorPayload | StockMovementCursorPayload,
): string {
  return Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
}

export function decodeStockBalanceCursor(
  cursor: string,
): Result<StockBalanceCursorPayload, InvalidArgumentError> {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf-8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      typeof parsed?.['warehouseId'] !== 'string' ||
      !parsed['warehouseId'].trim() ||
      typeof parsed?.['productId'] !== 'string' ||
      !parsed['productId'].trim()
    ) {
      return Result.fail(new InvalidArgumentError('Invalid balance cursor.'));
    }
    return Result.ok({
      warehouseId: parsed['warehouseId'],
      productId: parsed['productId'],
    });
  } catch {
    return Result.fail(new InvalidArgumentError('Malformed balance cursor.'));
  }
}

export function decodeStockMovementCursor(
  cursor: string,
): Result<StockMovementCursorPayload, InvalidArgumentError> {
  try {
    const raw = Buffer.from(cursor, 'base64url').toString('utf-8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      typeof parsed?.['occurredAt'] !== 'string' ||
      typeof parsed?.['id'] !== 'string' ||
      !parsed['id'].trim()
    ) {
      return Result.fail(new InvalidArgumentError('Invalid movement cursor.'));
    }
    const timestamp = Date.parse(parsed['occurredAt']);
    if (Number.isNaN(timestamp)) {
      return Result.fail(
        new InvalidArgumentError('Invalid movement cursor timestamp.'),
      );
    }
    return Result.ok({
      occurredAt: new Date(timestamp).toISOString(),
      id: parsed['id'],
    });
  } catch {
    return Result.fail(new InvalidArgumentError('Malformed movement cursor.'));
  }
}
