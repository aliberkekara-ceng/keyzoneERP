export interface GetStockBalanceQuery {
  readonly tenantId?: string;
  readonly warehouseId: string;
  readonly productId: string;
}
