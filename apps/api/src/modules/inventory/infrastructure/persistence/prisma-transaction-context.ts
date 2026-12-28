import { AsyncLocalStorage } from 'node:async_hooks';
import type { Prisma, PrismaClient } from '@prisma/client';

export type PrismaTransactionClient = Prisma.TransactionClient;

/**
 * PrismaTransactionContext
 *
 * Node.js AsyncLocalStorage kullanarak aktif transaction nesnesini (tx)
 * iş parçacığı bağlamında saklar. Repository'ler metot imzalarını kirletmeden
 * otomatik olarak bu transaction nesnesini kullanır.
 */
export class PrismaTransactionContext {
  private static readonly storage =
    new AsyncLocalStorage<PrismaTransactionClient>();

  public static run<R>(
    tx: PrismaTransactionClient,
    fn: () => Promise<R>,
  ): Promise<R> {
    return this.storage.run(tx, fn);
  }

  public static getStore(): PrismaTransactionClient | undefined {
    return this.storage.getStore();
  }

  public static getClient(
    defaultClient: PrismaClient,
  ): PrismaClient | PrismaTransactionClient {
    return this.storage.getStore() ?? defaultClient;
  }

  /**
   * Aktif bir UnitOfWork transaction'ı varsa onu kullanır; yoksa kısa bir
   * transaction açıp `app.current_tenant_id` oturum değişkenini ayarlayarak
   * PostgreSQL RLS (`NOBYPASSRLS`) altında da güvenli okuma/yazma sağlar.
   */
  public static async withTenantClient<R>(
    defaultClient: PrismaClient,
    tenantId: string,
    fn: (client: PrismaTransactionClient) => Promise<R>,
  ): Promise<R> {
    const existingTx = this.storage.getStore();
    if (existingTx) {
      return fn(existingTx);
    }

    return defaultClient.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.current_tenant_id', ${tenantId}, true)`;
      return fn(tx);
    });
  }
}

