import { ProductLookupPort } from '../../application/ports/product-lookup.port.js';

/**
 * ProductLookupStubAdapter
 *
 * Catalog modülü yazılana kadar v1'de kullanılan geçici (stub) adaptördür (§3).
 * Varsayılan olarak boş olmayan her `productId` değerini geçerli kabul eder.
 * Testlerde geçersiz ürün senaryolarını doğrulamak için `disallowProduct()` kullanılabilir.
 */
export class ProductLookupStubAdapter implements ProductLookupPort {
  private readonly disallowedProducts = new Set<string>();

  public async exists(tenantId: string, productId: string): Promise<boolean> {
    if (!tenantId?.trim() || !productId?.trim()) {
      return false;
    }
    return !this.disallowedProducts.has(`${tenantId}:${productId}`);
  }

  public disallowProduct(tenantId: string, productId: string): void {
    this.disallowedProducts.add(`${tenantId}:${productId}`);
  }
}
