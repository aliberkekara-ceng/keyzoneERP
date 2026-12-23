import {
  HttpStatus,
  Injectable,
  type ArgumentMetadata,
  type PipeTransform,
} from '@nestjs/common';
import type { ZodType } from 'zod';
import { ProblemHttpException } from './problem-details.exception.js';

/**
 * ZodValidationPipe
 *
 * `@keyzone/contracts` içindeki paylaşılan Zod şemalarıyla sunucu tarafı girdi doğrulaması yapar.
 * Geçersiz isteklerde RFC 7807 `application/problem+json` (422 Validation Failed) fırlatır.
 */
@Injectable()
export class ZodValidationPipe<TOutput> implements PipeTransform<
  unknown,
  TOutput
> {
  constructor(private readonly schema: ZodType<TOutput>) {}

  public transform(value: unknown, metadata: ArgumentMetadata): TOutput {
    if (
      metadata.type === 'body' &&
      (value === null || value === undefined || typeof value !== 'object')
    ) {
      throw new ProblemHttpException({
        status: HttpStatus.BAD_REQUEST,
        code: 'INVALID_REQUEST_BODY',
        title: 'Bad Request',
        detail: 'Request body must be a valid JSON object.',
      });
    }

    const parsed = this.schema.safeParse(value ?? {});
    if (!parsed.success) {
      throw new ProblemHttpException({
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        code: 'VALIDATION_ERROR',
        title: 'Validation Failed',
        detail: 'One or more request fields failed validation.',
        errors: parsed.error.issues.map((issue) => ({
          field: issue.path.join('.') || metadata.data || metadata.type,
          message: issue.message,
        })),
      });
    }

    return parsed.data;
  }
}
