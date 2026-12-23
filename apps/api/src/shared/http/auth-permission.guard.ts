import {
  HttpStatus,
  Injectable,
  SetMetadata,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { verifyAccessToken } from './jwt-token.util.js';
import { ProblemHttpException } from './problem-details.exception.js';
import {
  RequestContextStorage,
  type AuthenticatedPrincipal,
} from './request-context.storage.js';

export const IS_PUBLIC_ROUTE_KEY = 'isPublicRoute';
export const REQUIRED_PERMISSION_KEY = 'requiredPermission';

/**
 * Her endpoint varsayılan olarak korumalıdır (AGENTS.md §9).
 * Yalnızca açıkça `@PublicRoute()` ile işaretlenen uçlar kimlik doğrulaması gerektirmez.
 */
export const PublicRoute = () => SetMetadata(IS_PUBLIC_ROUTE_KEY, true);

/**
 * Endpoint için gerekli izni (`inventory.stock.receive` vb.) tanımlar.
 * Asıl iş katmanı kontrolüyle birlikte çift katmanlı savunma sağlar (AGENTS.md §9).
 */
export const RequirePermission = (permission: string) =>
  SetMetadata(REQUIRED_PERMISSION_KEY, permission);

export interface RequestWithPrincipal extends Request {
  principal?: AuthenticatedPrincipal;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  public canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(
      IS_PUBLIC_ROUTE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithPrincipal>();
    const authHeader = request.header('authorization')?.trim();

    if (!authHeader || !authHeader.toLowerCase().startsWith('bearer ')) {
      throw new ProblemHttpException({
        status: HttpStatus.UNAUTHORIZED,
        code: 'AUTHENTICATION_REQUIRED',
        title: 'Unauthorized',
        detail: 'A valid Bearer access token is required.',
      });
    }

    const token = authHeader.slice(7).trim();
    const principal = verifyAccessToken(token);

    if (!principal) {
      throw new ProblemHttpException({
        status: HttpStatus.UNAUTHORIZED,
        code: 'INVALID_ACCESS_TOKEN',
        title: 'Unauthorized',
        detail: 'Access token is invalid or expired.',
      });
    }

    request.principal = principal;
    RequestContextStorage.setPrincipal(principal);
    return true;
  }
}

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  public canActivate(context: ExecutionContext): boolean {
    const requiredPermission = this.reflector.getAllAndOverride<
      string | undefined
    >(REQUIRED_PERMISSION_KEY, [context.getHandler(), context.getClass()]);

    if (!requiredPermission) {
      return true;
    }

    const request = context.switchToHttp().getRequest<RequestWithPrincipal>();
    const principal =
      request.principal ?? RequestContextStorage.getPrincipal();

    if (!principal) {
      throw new ProblemHttpException({
        status: HttpStatus.UNAUTHORIZED,
        code: 'AUTHENTICATION_REQUIRED',
        title: 'Unauthorized',
        detail: 'Authentication context is missing.',
      });
    }

    if (!principal.permissions.includes(requiredPermission)) {
      throw new ProblemHttpException({
        status: HttpStatus.FORBIDDEN,
        code: 'INSUFFICIENT_PERMISSION',
        title: 'Forbidden',
        detail: `Missing required permission: '${requiredPermission}'.`,
      });
    }

    return true;
  }
}
