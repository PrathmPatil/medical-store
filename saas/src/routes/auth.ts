import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config';

export const authRouter = Router();

/**
 * Scaffold endpoints — wire to PostgreSQL users/sessions/MFA in Phase 1.
 * Desktop clients will exchange credentials for a token + device registration.
 */
authRouter.post('/login', async (req, res) => {
  const body = z
    .object({
      username: z.string().min(1),
      password: z.string().min(1),
      deviceFingerprint: z.string().optional(),
      organizationSlug: z.string().optional(),
    })
    .safeParse(req.body);

  if (!body.success) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', details: body.error.flatten() });
  }

  // TODO: verify password_hash, create session, optional MFA challenge
  res.status(501).json({
    error: 'NOT_IMPLEMENTED',
    message: 'Auth login scaffold ready — implement against users/memberships/sessions tables',
    mfaRequired: config.features.mfa,
    next: ['POST /api/v1/auth/mfa/verify', 'POST /api/v1/auth/password-reset/request'],
  });
});

authRouter.post('/password-reset/request', async (req, res) => {
  const body = z.object({ email: z.string().email() }).safeParse(req.body);
  if (!body.success) {
    return res.status(400).json({ error: 'VALIDATION_ERROR' });
  }
  // TODO: insert password_reset_tokens + send email via adapters.email
  res.status(202).json({
    ok: true,
    message: 'If the account exists, a reset email will be queued (scaffold)',
  });
});

authRouter.post('/mfa/verify', async (_req, res) => {
  if (!config.features.mfa) {
    return res.status(400).json({ error: 'SUBSCRIPTION_FEATURE_DISABLED', feature: 'mfa' });
  }
  res.status(501).json({ error: 'NOT_IMPLEMENTED', message: 'MFA verify scaffold' });
});

authRouter.get('/me', async (req, res) => {
  res.json({
    userId: req.tenant?.userId || null,
    organizationId: req.tenant?.organizationId || null,
    roles: req.tenant?.roles || [],
    note: 'Replace header-based identity with JWT in Phase 1',
  });
});
