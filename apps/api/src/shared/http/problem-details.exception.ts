import { HttpException } from '@nestjs/common';
import type { ProblemValidationFieldError } from '@keyzone/contracts';

export interface ProblemExceptionInit {
  readonly status: number;
  readonly code: string;
  readonly title: string;
  readonly detail: string;
  readonly type?: string;
  readonly errors?: readonly ProblemValidationFieldError[];
}

/**
 * ProblemHttpException
 *
 * RFC 7807 (`application/problem+json`) hata yanıtı üretmek için kullanılan standart HTTP istisnası.
 */
export class ProblemHttpException extends HttpException {
  public readonly problemType: string;
  public readonly title: string;
  public readonly detail: string;
  public readonly code: string;
  public readonly errors?: readonly ProblemValidationFieldError[];

  constructor(init: ProblemExceptionInit) {
    const slug = init.code.toLowerCase().replace(/_/g, '-');
    const problemType = init.type ?? `https://keyzone.erp/problems/${slug}`;

    super(
      {
        type: problemType,
        title: init.title,
        status: init.status,
        detail: init.detail,
        code: init.code,
        errors: init.errors,
      },
      init.status,
    );

    this.problemType = problemType;
    this.title = init.title;
    this.detail = init.detail;
    this.code = init.code;
    this.errors = init.errors;
  }
}
