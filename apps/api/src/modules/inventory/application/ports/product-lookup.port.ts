/**
 * ProductLookupPort
 *
 * Inventory modülü Catalog modülünün iç tablolarına veya modellerine doğrudan
 * erişmez (§3 Modül Sınırı). Bir ürünün ilgili tenant altında var olup olmadığını
 * bu port üzerinden doğrular.
 */
export interface ProductLookupPort {
  exists(tenantId: string, productId: string): Promise<boolean>;
}
