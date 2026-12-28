import { Result } from '../../../../shared/kernel/result.js';
import {
  DomainError,
  InsufficientPermissionError,
} from '../../domain/errors/index.js';
import {
  CurrentTenantPort,
  InventoryPermissions,
} from '../ports/current-tenant.port.js';
import type {
  InventoryReadModelPort,
  WarehouseReadDto,
} from '../ports/inventory-read-model.port.js';

export interface ListWarehousesQuery {
  readonly tenantId?: string;
  readonly onlyActive?: boolean;
}

export class ListWarehousesHandler {
  constructor(
    private readonly readModel: InventoryReadModelPort,
    private readonly currentTenant: CurrentTenantPort,
  ) {}

  public async execute(
    query: ListWarehousesQuery = {},
  ): Promise<Result<readonly WarehouseReadDto[], DomainError>> {
    if (
      !this.currentTenant.hasPermission(InventoryPermissions.WAREHOUSE_READ) &&
      !this.currentTenant.hasPermission(InventoryPermissions.WAREHOUSE_MANAGE)
    ) {
      return Result.fail(
        new InsufficientPermissionError(InventoryPermissions.WAREHOUSE_READ),
      );
    }

    const tenantId = query.tenantId ?? this.currentTenant.getTenantId();
    const items = await this.readModel.listWarehouses({
      tenantId,
      onlyActive: query.onlyActive ?? false,
    });

    return Result.ok(items);
  }
}
