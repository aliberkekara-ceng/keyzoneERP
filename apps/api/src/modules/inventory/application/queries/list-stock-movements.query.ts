import type { StockMovementTypeDto } from '../ports/inventory-read-model.port.js';

export interface ListStockMovementsQuery {
  readonly tenantId?: string;
  readonly warehouseId?: string;
  readonly productId?: string;
  readonly type?: StockMovementTypeDto;
  readonly fromOccurredAt?: Date;
  readonly toOccurredAt?: Date;
  readonly cursor?: string;
  readonly limit?: number;
}
