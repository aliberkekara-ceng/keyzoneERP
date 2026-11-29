import { DomainError } from './domain-error.base.js';

export class AdjustmentReasonRequiredError extends DomainError {
  constructor() {
    super(
      'A non-empty reason (note) is required for stock adjustments and movement reversals.',
    );
  }
}
