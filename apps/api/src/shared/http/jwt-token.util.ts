import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AuthenticatedPrincipal } from './request-context.storage.js';

export interface AccessTokenPayload {
  readonly sub: string;
  readonly tenantId: string;
  readonly permissions: readonly string[];
  readonly exp?: number;
  readonly iat?: number;
}

const DEFAULT_DEV_JWT_SECRET = 'keyzone-dev-only-jwt-secret-change-in-prod';

export function resolveJwtSecret(explicitSecret?: string): string {
  const secret = explicitSecret ?? process.env['JWT_SECRET'];
  if (secret && secret.trim().length >= 16) {
    return secret.trim();
  }
  if (process.env['NODE_ENV'] === 'production') {
    throw new Error(
      'JWT_SECRET environment variable (>= 16 chars) is required in production.',
    );
  }
  return DEFAULT_DEV_JWT_SECRET;
}

/**
 * HS256 JWT Üretici (Testler ve v1 Auth entegrasyonu için)
 */
export function signAccessToken(
  payload: AccessTokenPayload,
  secret?: string,
): string {
  const signingKey = resolveJwtSecret(secret);
  const headerSegment = Buffer.from(
    JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
    'utf-8',
  ).toString('base64url');

  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload: AccessTokenPayload = {
    iat: payload.iat ?? nowSec,
    exp: payload.exp ?? nowSec + 900, // Varsayılan: 15 dk kısa ömürlü access token (AGENTS.md §9)
    ...payload,
  };

  const payloadSegment = Buffer.from(
    JSON.stringify(fullPayload),
    'utf-8',
  ).toString('base64url');

  const unsigned = `${headerSegment}.${payloadSegment}`;
  const signature = createHmac('sha256', signingKey)
    .update(unsigned)
    .digest('base64url');

  return `${unsigned}.${signature}`;
}

/**
 * HS256 JWT Doğrulayıcı
 *
 * İmza, süre (`exp`) ve zorunlu kiracı/kullanıcı (`tenantId`, `sub`) alanlarını doğrular.
 */
export function verifyAccessToken(
  token: string,
  secret?: string,
): AuthenticatedPrincipal | null {
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }

  const [headerSegment, payloadSegment, signatureSegment] = parts;
  if (!headerSegment || !payloadSegment || !signatureSegment) {
    return null;
  }

  const signingKey = resolveJwtSecret(secret);
  const expectedSig = createHmac('sha256', signingKey)
    .update(`${headerSegment}.${payloadSegment}`)
    .digest();

  let actualSig: Buffer;
  try {
    actualSig = Buffer.from(signatureSegment, 'base64url');
  } catch {
    return null;
  }

  if (
    actualSig.length !== expectedSig.length ||
    !timingSafeEqual(actualSig, expectedSig)
  ) {
    return null;
  }

  try {
    const header = JSON.parse(
      Buffer.from(headerSegment, 'base64url').toString('utf-8'),
    ) as Record<string, unknown>;
    if (header['alg'] !== 'HS256') {
      return null;
    }

    const payload = JSON.parse(
      Buffer.from(payloadSegment, 'base64url').toString('utf-8'),
    ) as Record<string, unknown>;

    const userId =
      typeof payload['sub'] === 'string' ? payload['sub'].trim() : '';
    const tenantId =
      typeof payload['tenantId'] === 'string' ? payload['tenantId'].trim() : '';
    if (!userId || !tenantId) {
      return null;
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload['exp'] === 'number' && payload['exp'] < nowSec) {
      return null;
    }

    const rawPermissions = Array.isArray(payload['permissions'])
      ? payload['permissions'].filter(
          (p): p is string => typeof p === 'string',
        )
      : [];

    return {
      tenantId,
      userId,
      permissions: rawPermissions,
    };
  } catch {
    return null;
  }
}
