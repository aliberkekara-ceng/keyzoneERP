import {
  Catch,
  HttpException,
  HttpStatus,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { ZodError } from 'zod';
import type { ProblemDetails } from '@keyzone/contracts';
import { ProblemHttpException } from './problem-details.exception.js';
import { RequestContextStorage } from './request-context.storage.js';

export const PROBLEM_JSON_CONTENT_TYPE = 'application/problem+json';

/**
 * ProblemDetailsExceptionFilter
 *
 * Tüm HTTP hatalarını AGENTS.md §8 uyarınca RFC 7807 (`application/problem+json`)
 * formatına dönüştürür. Beklenmeyen 500 hatalarında iç şema/stack detayı dışarı sızdırılmaz.
 */
@Catch()
export class ProblemDetailsExceptionFilter implements ExceptionFilter {
  public catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const traceId = RequestContextStorage.getTraceId();

    const problem = this.toProblemDetails(exception, traceId);

    response
      .status(problem.status)
      .setHeader('Content-Type', PROBLEM_JSON_CONTENT_TYPE)
      .setHeader('X-Trace-Id', traceId)
      .json(problem);
  }

  public toProblemDetails(exception: unknown, traceId: string): ProblemDetails {
    if (exception instanceof ProblemHttpException) {
      return {
        type: exception.problemType,
        title: exception.title,
        status: exception.getStatus(),
        detail: exception.detail,
        code: exception.code,
        traceId,
        ...(exception.errors && exception.errors.length > 0
          ? { errors: [...exception.errors] }
          : {}),
      };
    }

    if (exception instanceof ZodError) {
      return {
        type: 'https://keyzone.erp/problems/validation-error',
        title: 'Validation Failed',
        status: HttpStatus.UNPROCESSABLE_ENTITY,
        detail: 'One or more request fields failed validation.',
        code: 'VALIDATION_ERROR',
        traceId,
        errors: exception.issues.map((issue) => ({
          field: issue.path.join('.') || 'root',
          message: issue.message,
        })),
      };
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const rawResponse = exception.getResponse();
      const detail =
        typeof rawResponse === 'string'
          ? rawResponse
          : typeof (rawResponse as Record<string, unknown>)?.['message'] ===
              'string'
            ? String((rawResponse as Record<string, unknown>)['message'])
            : exception.message;

      const code = this.mapHttpStatusToCode(status);
      return {
        type: `https://keyzone.erp/problems/${code.toLowerCase().replace(/_/g, '-')}`,
        title: this.mapHttpStatusToTitle(status),
        status,
        detail,
        code,
        traceId,
      };
    }

    return {
      type: 'https://keyzone.erp/problems/internal-server-error',
      title: 'Internal Server Error',
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      detail: 'An unexpected error occurred while processing the request.',
      code: 'INTERNAL_SERVER_ERROR',
      traceId,
    };
  }

  private mapHttpStatusToCode(status: number): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return 'BAD_REQUEST';
      case HttpStatus.UNAUTHORIZED:
        return 'UNAUTHORIZED';
      case HttpStatus.FORBIDDEN:
        return 'FORBIDDEN';
      case HttpStatus.NOT_FOUND:
        return 'NOT_FOUND';
      case HttpStatus.CONFLICT:
        return 'CONFLICT';
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return 'VALIDATION_ERROR';
      default:
        return 'HTTP_ERROR';
    }
  }

  private mapHttpStatusToTitle(status: number): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return 'Bad Request';
      case HttpStatus.UNAUTHORIZED:
        return 'Unauthorized';
      case HttpStatus.FORBIDDEN:
        return 'Forbidden';
      case HttpStatus.NOT_FOUND:
        return 'Resource Not Found';
      case HttpStatus.CONFLICT:
        return 'Conflict';
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return 'Validation Failed';
      default:
        return 'Request Failed';
    }
  }
}
