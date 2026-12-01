import { Router } from 'express';
import { z } from 'zod';
import {
  joinMedicalShop,
  ownerSnapshot,
  provisionMedicalShop,
  registerMedicalShop,
} from '../cloudStore';

export const ownerRouter = Router();

function requirePlatformOwner(req: { header: (name: string) => string | undefined }, res: { status: (code: number) => { json: (body: unknown) => void } }, next: () => void) {
  const expected = (process.env.PLATFORM_OWNER_KEY || '').trim();
  const got = (req.header('x-platform-key') || '').trim();
  if (!expected || got !== expected) {
    res.status(401).json({ error: 'PLATFORM_OWNER_REQUIRED' });
    return;
  }
  next();
}

ownerRouter.get('/shops', (req, res) => {
  requirePlatformOwner(req, res, async () => {
    const snapshot = await ownerSnapshot();
    res.json({ ok: true, ...snapshot });
  });
});

const provisionSchema = z.object({
  name: z.string().min(1),
  ownerName: z.string().optional(),
  storeCode: z.string().optional(),
});

/** Application owner creates a medical shop org + shop code (no device yet). */
ownerRouter.post('/provision-shop', (req, res) => {
  requirePlatformOwner(req, res, async () => {
    const parsed = provisionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const shop = await provisionMedicalShop(parsed.data);
    res.json({ ok: true, ...shop });
  });
});

const registerSchema = z.object({
  name: z.string().min(1),
  deviceId: z.string().min(3),
  kind: z.string().optional(),
  ownerName: z.string().optional(),
});

ownerRouter.post('/register-shop', (req, res) => {
  requirePlatformOwner(req, res, async () => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
    }
    const shop = await registerMedicalShop(parsed.data);
    res.json({ ok: true, ...shop });
  });
});

const joinSchema = z.object({
  shopCode: z.string().min(4),
  deviceId: z.string().min(3),
  kind: z.string().optional(),
  label: z.string().optional(),
});

ownerRouter.post('/join-shop', async (req, res) => {
  const parsed = joinSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
  }
  const shop = await joinMedicalShop(parsed.data);
  if (!shop) return res.status(404).json({ error: 'SHOP_CODE_NOT_FOUND' });
  res.json({ ok: true, ...shop });
});
