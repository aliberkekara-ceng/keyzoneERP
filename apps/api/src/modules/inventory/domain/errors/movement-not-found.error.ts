import { DomainError } from './domain-error.base.js';

export class MovementNotFoundError extends DomainError {
  constructor(movementId: string) {
    super(`Stock movement '${movementId}' was not found.`);
  }
}
