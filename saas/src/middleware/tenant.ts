import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';

export type TenantContext = {
  organizationId?: string;
  userId?: string;
  branchId?: string;
  storeId?: string;
  roles?: string[];
  correlationId: string;
  authMethod?: 'bearer' | 'device' | 'scaffold';
};

declare global {
  namespace Express {
    interface Request {
      tenant?: TenantContext;
    }
  }
}

/** Local-dev default until JWT issues real org claims */
export const SCAFFOLD_ORG_ID = '00000000-0000-4000-8000-000000000001';

function timingSafeEqualStr(a: string, b: string) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/**
 * Auth attachment:
 * - Prefer Authorization: Bearer <token> (JWT or opaque) — token must match SYNC_API_TOKEN
 * - Or X-Device-Secret matching SYNC_DEVICE_SECRET + x-organization-id
 * - Header-only org claims are rejected in production
 */
export function attachTenantContext(req: Request, _res: Response, next: NextFunction) {
  const correlationId =
    (req.header('x-correlation-id') as string) ||
    `corr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  const bearer = (req.header('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const deviceSecret = (req.header('x-device-secret') || '').trim();
  const expectedToken = (process.env.SYNC_API_TOKEN || '').trim();
  const expectedDevice = (process.env.SYNC_DEVICE_SECRET || '').trim();

  let authMethod: TenantContext['authMethod'] | undefined;
  let organizationId = req.header('x-organization-id') || undefined;

  if (bearer && expectedToken && timingSafeEqualStr(bearer, expectedToken)) {
    authMethod = 'bearer';
  } else if (deviceSecret && expectedDevice && timingSafeEqualStr(deviceSecret, expectedDevice)) {
    authMethod = 'device';
  }

  req.tenant = {
    organizationId,
    userId: req.header('x-user-id') || undefined,
    branchId: req.header('x-branch-id') || undefined,
    storeId: req.header('x-store-id') || undefined,
    roles: (req.header('x-roles') || '').split(',').filter(Boolean),
    correlationId,
    authMethod,
  };
  next();
}

export function requireTenant(req: Request, res: Response, next: NextFunction) {
  const isProd = process.env.NODE_ENV === 'production';
  const expectedToken = (process.env.SYNC_API_TOKEN || '').trim();
  // Local runs with no shared secret accept the organization header the apps already send.
  // Production, or any process that set SYNC_API_TOKEN, still requires that secret.
  const allowScaffold =
    !isProd &&
    !expectedToken &&
    (process.env.ALLOW_SYNC_SCAFFOLD !== 'false');

  if (req.tenant?.authMethod === 'bearer' || req.tenant?.authMethod === 'device') {
    if (!req.tenant.organizationId && allowScaffold) {
      req.tenant.organizationId = SCAFFOLD_ORG_ID;
    }
    if (!req.tenant.organizationId) {
      return res.status(401).json({
        error: 'TENANT_SCOPE_DENIED',
        message: 'Authenticated request requires x-organization-id',
        correlationId: req.tenant?.correlationId,
      });
    }
    return next();
  }

  // Production: never trust header-only org identity
  if (isProd) {
    return res.status(401).json({
      error: 'TENANT_SCOPE_DENIED',
      message:
        'Production requires Authorization: Bearer (SYNC_API_TOKEN) or X-Device-Secret (SYNC_DEVICE_SECRET)',
      correlationId: req.tenant?.correlationId,
    });
  }

  // Dev scaffold only when explicitly enabled
  if (allowScaffold) {
    req.tenant = {
      ...(req.tenant || { correlationId: `corr_${Date.now()}` }),
      organizationId: req.tenant?.organizationId || SCAFFOLD_ORG_ID,
      correlationId: req.tenant?.correlationId || `corr_${Date.now()}`,
      authMethod: 'scaffold',
    };
    return next();
  }

  return res.status(401).json({
    error: 'TENANT_SCOPE_DENIED',
    message:
      'Set SYNC_API_TOKEN or SYNC_DEVICE_SECRET. Local header-only sync is off when NODE_ENV=production or ALLOW_SYNC_SCAFFOLD=false',
    correlationId: req.tenant?.correlationId,
  });
}

export const ERROR_CODES = [
  'TENANT_SCOPE_DENIED',
  'PERMISSION_DENIED',
  'STOCK_INSUFFICIENT',
  'BATCH_EXPIRED',
  'BATCH_QUARANTINED',
  'PRICE_RULE_INVALID',
  'RETURN_QUANTITY_EXCEEDED',
  'IDEMPOTENCY_KEY_REUSED',
  'SYNC_CONFLICT',
  'SUBSCRIPTION_FEATURE_DISABLED',
] as const;
