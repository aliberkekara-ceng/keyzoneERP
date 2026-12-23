import { HttpStatus, Injectable } from '@nestjs/common';
import {
  ProblemHttpException,
  RequestContextStorage,
} from '../../../../shared/http/index.js';
import type {
  CurrentTenantPort,
  InventoryPermission,
} from '../../application/ports/current-tenant.port.js';

/**
 * HttpCurrentTenantAdapter
 *
 * Aktif HTTP isteğinin `AsyncLocalStorage` (`RequestContextStorage`) içindeki
 * doğrulanmış JWT kimliğinden `tenantId`, `userId` ve `permissions` bilgilerini
 * Inventory application katmanına (`CurrentTenantPort`) sağlar.
 */
@Injectable()
export class HttpCurrentTenantAdapter implements CurrentTenantPort {
  public getTenantId(): string {
    const principal = RequestContextStorage.getPrincipal();
    if (!principal) {
      throw new ProblemHttpException({
        status: HttpStatus.UNAUTHORIZED,
        code: 'AUTHENTICATION_REQUIRED',
        title: 'Unauthorized',
        detail: 'Active tenant context is missing.',
      });
    }
    return principal.tenantId;
  }

  public getUserId(): string {
    const principal = RequestContextStorage.getPrincipal();
    if (!principal) {
      throw new ProblemHttpException({
        status: HttpStatus.UNAUTHORIZED,
        code: 'AUTHENTICATION_REQUIRED',
        title: 'Unauthorized',
        detail: 'Active user context is missing.',
      });
    }
    return principal.userId;
  }

  public hasPermission(permission: InventoryPermission | string): boolean {
    const principal = RequestContextStorage.getPrincipal();
    if (!principal) {
      return false;
    }
    return principal.permissions.includes(permission);
  }
}
