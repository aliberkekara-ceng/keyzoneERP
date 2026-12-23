import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export interface AuthenticatedPrincipal {
  readonly tenantId: string;
  readonly userId: string;
  readonly permissions: readonly string[];
}

export interface HttpRequestContext {
  readonly traceId: string;
  principal: AuthenticatedPrincipal | null;
}

/**
 * RequestContextStorage
 *
 * Her HTTP isteği boyunca `traceId` ve kimliği doğrulanmış kullanıcı/kiracı (`principal`)
 * bilgisini NestJS `Scope.REQUEST` performans maliyeti olmadan `AsyncLocalStorage` içinde taşır.
 */
export class RequestContextStorage {
  private static readonly storage = new AsyncLocalStorage<HttpRequestContext>();

  public static run<T>(context: HttpRequestContext, fn: () => T): T {
    return this.storage.run(context, fn);
  }

  public static getContext(): HttpRequestContext | undefined {
    return this.storage.getStore();
  }

  public static getTraceId(): string {
    return this.storage.getStore()?.traceId ?? randomUUID();
  }

  public static setPrincipal(principal: AuthenticatedPrincipal): void {
    const store = this.storage.getStore();
    if (store) {
      store.principal = principal;
    }
  }

  public static getPrincipal(): AuthenticatedPrincipal | null {
    return this.storage.getStore()?.principal ?? null;
  }
}

export function requestContextMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  const headerTraceId = req.header('x-trace-id')?.trim();
  const traceId =
    headerTraceId && headerTraceId.length <= 128 ? headerTraceId : randomUUID();

  res.setHeader('X-Trace-Id', traceId);

  RequestContextStorage.run({ traceId, principal: null }, () => {
    next();
  });
}
