export interface GetMovementHistoryForProductQuery {
  readonly tenantId?: string;
  readonly productId: string;
  readonly warehouseId?: string;
  readonly fromOccurredAt?: Date;
  readonly toOccurredAt?: Date;
  readonly cursor?: string;
  readonly limit?: number;
}
