import { Router } from 'express';
import { z } from 'zod';
import { requireTenant } from '../middleware/tenant';

export const organizationsRouter = Router();

organizationsRouter.post('/', async (req, res) => {
  const body = z
    .object({
      legalName: z.string().min(1),
      displayName: z.string().min(1),
      slug: z.string().min(2).regex(/^[a-z0-9-]+$/),
      timezone: z.string().default('Asia/Kolkata'),
      planCode: z.enum(['starter', 'growth', 'multi_branch', 'enterprise']).default('starter'),
    })
    .safeParse(req.body);

  if (!body.success) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', details: body.error.flatten() });
  }

  // TODO: insert organizations + default branch/store + owner membership + trial subscription
  res.status(501).json({
    error: 'NOT_IMPLEMENTED',
    message: 'Tenant onboarding scaffold ready',
    payload: body.data,
  });
});

organizationsRouter.get('/:id', requireTenant, async (req, res) => {
  if (req.tenant?.organizationId !== req.params.id) {
    return res.status(403).json({ error: 'TENANT_SCOPE_DENIED' });
  }
  res.status(501).json({
    error: 'NOT_IMPLEMENTED',
    message: 'Load organization profile, branches, subscription entitlements',
  });
});

organizationsRouter.post('/:id/branches', requireTenant, async (req, res) => {
  res.status(501).json({
    error: 'NOT_IMPLEMENTED',
    message: 'Create branch/store — gate with FEATURE_MULTI_BRANCH / plan entitlements',
    body: req.body,
  });
});

organizationsRouter.get('/:id/usage', requireTenant, async (_req, res) => {
  res.status(501).json({
    error: 'NOT_IMPLEMENTED',
    message: 'Return usage_counters for the billing period',
  });
});
