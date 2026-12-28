import { HttpStatus } from '@nestjs/common';
import { ProblemHttpException } from '../../../../shared/http/index.js';

const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

export function normalizeIdempotencyKeyHeader(
  rawHeader?: string | string[],
): string | undefined {
  if (rawHeader === undefined) {
    return undefined;
  }

  if (Array.isArray(rawHeader)) {
    throw new ProblemHttpException({
      status: HttpStatus.BAD_REQUEST,
      code: 'INVALID_IDEMPOTENCY_KEY',
      title: 'Bad Request',
      detail: 'Multiple Idempotency-Key headers are not allowed.',
    });
  }

  const trimmed = rawHeader.trim();
  if (!trimmed) {
    return undefined;
  }

  if (trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new ProblemHttpException({
      status: HttpStatus.UNPROCESSABLE_ENTITY,
      code: 'INVALID_IDEMPOTENCY_KEY',
      title: 'Validation Failed',
      detail: `Idempotency-Key must be at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`,
    });
  }

  return trimmed;
}
