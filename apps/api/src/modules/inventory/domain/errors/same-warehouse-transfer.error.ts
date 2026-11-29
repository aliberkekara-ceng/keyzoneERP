import { DomainError } from './domain-error.base.js';

export class SameWarehouseTransferError extends DomainError {
  constructor(warehouseId: string) {
    super(
      `Cannot transfer stock to the same warehouse ('${warehouseId}'). Source and destination warehouses must be different.`,
    );
  }
}
