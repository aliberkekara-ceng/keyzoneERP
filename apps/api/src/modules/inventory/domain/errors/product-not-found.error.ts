import { DomainError } from './domain-error.base.js';

export class ProductNotFoundError extends DomainError {
  constructor(productId: string) {
    super(`Product '${productId}' was not found or is not active.`);
  }
}
