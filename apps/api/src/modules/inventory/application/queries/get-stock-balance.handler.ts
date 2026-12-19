import { Result } from '../../../../shared/kernel/result.js';
import {
  DomainError,
  InsufficientPermissionError,
  InvalidArgumentError,
} from '../../domain/errors/index.js';
import {
  CurrentTenantPort,
  InventoryPermissions,
} from '../ports/current-tenant.port.js';
import type {
  InventoryReadModelPort,
  StockBalanceReadDto,
} from '../ports/inventory-read-model.port.js';
import type { GetStockBalanceQuery } from './get-stock-balance.query.js';

export class GetStockBalanceHandler {
  constructor(
    private readonly readModel: InventoryReadModelPort,
    private readonly currentTenant: CurrentTenantPort,
  ) {}

  public async execute(
    query: GetStockBalanceQuery,
  ): Promise<Result<StockBalanceReadDto | null, DomainError>> {
    if (!this.currentTenant.hasPermission(InventoryPermissions.STOCK_READ)) {
      return Result.fail(
        new InsufficientPermissionError(InventoryPermissions.STOCK_READ),
      );
    }

    const warehouseId = query.warehouseId?.trim();
    if (!warehouseId) {
      return Result.fail(new InvalidArgumentError('Warehouse ID is required.'));
    }

    const productId = query.productId?.trim();
    if (!productId) {
      return Result.fail(new InvalidArgumentError('Product ID is required.'));
    }

    const tenantId = query.tenantId ?? this.currentTenant.getTenantId();

    const dto = await this.readModel.findStockBalance({
      tenantId,
      warehouseId,
      productId,
    });

    return Result.ok(dto);
  }
}
