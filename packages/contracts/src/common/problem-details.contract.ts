import { z } from 'zod';

export const ProblemValidationFieldErrorSchema = z.object({
  field: z.string(),
  message: z.string(),
});

/**
 * RFC 7807 (`application/problem+json`) Standart Hata Şeması (AGENTS.md §8)
 */
export const ProblemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  code: z.string(),
  traceId: z.string(),
  errors: z.array(ProblemValidationFieldErrorSchema).optional(),
});

export type ProblemValidationFieldError = z.infer<
  typeof ProblemValidationFieldErrorSchema
>;
export type ProblemDetails = z.infer<typeof ProblemDetailsSchema>;
