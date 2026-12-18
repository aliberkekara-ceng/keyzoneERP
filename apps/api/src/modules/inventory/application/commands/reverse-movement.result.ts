/**
 * ReverseMovementResult
 *
 * Bir stok hareketi ters kayıtla iptal edildiğinde dönen çıktı DTO'su.
 */
export interface ReverseMovementResult {
  readonly reversalMovementId: string;
  readonly reversedMovementId: string;
  readonly reversalType: string;
  readonly direction: 'IN' | 'OUT';
  readonly warehouseId: string;
  readonly productId: string;
  readonly quantity: string;
  readonly unit: string;
  readonly reason: string;
  readonly createdBy: string;
  readonly onHandAfter: string;
  readonly availableAfter: string;
  readonly occurredAt: Date;
  readonly idempotentReplay: boolean;
}
