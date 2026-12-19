export interface ListStockBalancesQuery {
  readonly tenantId?: string;
  readonly warehouseId?: string;
  readonly productId?: string;
  readonly onlyPositive?: boolean;
  readonly cursor?: string;
  readonly limit?: number;
}
