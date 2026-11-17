import { DomainError } from './domain-error.base.js';

export class WarehouseNotFoundError extends DomainError {
  constructor(warehouseId: string) {
    super(`Warehouse '${warehouseId}' was not found.`);
  }
}
