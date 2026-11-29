import { createHash } from 'node:crypto';

/**
 * (tenantId, operation, idempotencyKey) üçlüsünden deterministik bir UUID üretir.
 *
 * Bu sayede şemaya ekstra kolon veya tablo eklemeden `stock_movements` tablosunun
 * birincil anahtarı (PK) üzerinden hem uygulama hem veritabanı seviyesinde
 * mükerrer hareket oluşumu engellenir.
 */
export function deriveIdempotentMovementId(
  tenantId: string,
  operation: string,
  idempotencyKey: string,
): string {
  const hash = createHash('sha256')
    .update(`${tenantId}:${operation}:${idempotencyKey}`)
    .digest('hex');

  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    `5${hash.slice(13, 16)}`,
    `8${hash.slice(17, 20)}`,
    hash.slice(20, 32),
  ].join('-');
}
