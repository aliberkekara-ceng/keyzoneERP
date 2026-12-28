import { Reservation } from '../../domain/entities/reservation.entity.js';
import { OptimisticLockError } from '../../domain/errors/index.js';
import type { ReservationRepositoryPort } from '../ports/reservation.repository.port.js';

/**
 * InMemoryReservationRepository
 *
 * YALNIZCA birim testlerinde kullanılan bellek-içi (RAM) sahte rezervasyon repository'si.
 * Gerçek PostgreSQL repository'si gibi bağımsız snapshot döner ve `version` kontrolü yapar.
 */
export class InMemoryReservationRepository implements ReservationRepositoryPort {
  private readonly items = new Map<string, Reservation>();

  private key(tenantId: string, id: string): string {
    return `${tenantId}::${id}`;
  }

  public async findById(
    tenantId: string,
    reservationId: string,
  ): Promise<Reservation | null> {
    const stored = this.items.get(this.key(tenantId, reservationId));
    if (!stored) {
      return null;
    }

    return Reservation.reconstitute({
      id: stored.id,
      tenantId: stored.tenantId,
      warehouseId: stored.warehouseId,
      productId: stored.productId,
      quantity: stored.quantity,
      reference: stored.reference,
      status: stored.status,
      expiresAt: stored.expiresAt,
      consumedMovementId: stored.consumedMovementId,
      version: stored.version,
      createdAt: stored.createdAt,
      updatedAt: stored.updatedAt,
    });
  }

  public async save(reservation: Reservation): Promise<void> {
    const k = this.key(reservation.tenantId, reservation.id);
    const existing = this.items.get(k);

    if (existing && existing.version !== reservation.version) {
      throw new OptimisticLockError(
        'Reservation',
        reservation.id,
        reservation.version,
      );
    }

    const nextVersion = existing ? existing.version + 1 : 1;
    this.items.set(
      k,
      Reservation.reconstitute({
        id: reservation.id,
        tenantId: reservation.tenantId,
        warehouseId: reservation.warehouseId,
        productId: reservation.productId,
        quantity: reservation.quantity,
        reference: reservation.reference,
        status: reservation.status,
        expiresAt: reservation.expiresAt,
        consumedMovementId: reservation.consumedMovementId,
        version: nextVersion,
        createdAt: reservation.createdAt,
        updatedAt: reservation.updatedAt,
      }),
    );
  }

  public getAll(): Reservation[] {
    return Array.from(this.items.values());
  }
}
