import { DomainError } from './domain-error.base.js';

export class FutureMovementDateError extends DomainError {
  constructor(occurredAt: Date, now: Date) {
    super(
      `Stock movement date (${occurredAt.toISOString()}) cannot be in the future (current time: ${now.toISOString()}).`,
    );
  }
}
