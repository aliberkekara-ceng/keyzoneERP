/**
 * ReverseMovementCommand
 *
 * Hatalı veya iptal edilen bir stok hareketini fiziksel olarak silmeden/güncellemeden
 * tam zıt yönde yeni bir ters hareketle (`reversesMovementId` dolu) nötrlemek için girdi DTO'su.
 * - `inventory.stock.adjust` izni gerektirir.
 * - Denetlenebilirlik gereği `reason` (iptal/ters kayıt gerekçesi) zorunludur (§8.6, §13 Step 12).
 */
export interface ReverseMovementCommand {
  readonly tenantId?: string;
  readonly movementId: string;
  readonly reason: string;
  readonly occurredAt?: Date;
  readonly idempotencyKey?: string;
}
