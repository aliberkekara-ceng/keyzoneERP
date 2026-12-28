import { DomainError } from './domain-error.base.js';

export class ReservationNotFoundError extends DomainError {
  constructor(reservationId: string) {
    super(`Reservation '${reservationId}' was not found.`);
  }
}
