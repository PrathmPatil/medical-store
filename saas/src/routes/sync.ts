import { Router } from 'express';
import { z } from 'zod';
import { requireTenant } from '../middleware/tenant';
import { deviceBelongsToOrg, pullChanges, pushOperations, syncStatus } from '../cloudStore';

export const syncRouter = Router();

const pushSchema = z.object({
  deviceId: z.string().uuid().or(z.string().min(1)),
  operations: z.array(
    z.object({
      operationId: z.string().min(8),
      type: z.enum([
        'sale.create',
        'sale.void',
        'purchase.receive',
        'stock.adjust',
        'return.create',
        'delivery.event',
        'chat.send',
        'audit.backup',
        'user.upsert',
        'medicine.upsert',
        'customer.upsert',
        'supplier.upsert',
        'batch.upsert',
      ]),
      occurredAt: z.string(),
      payload: z.record(z.unknown()),
    })
  ),
});

async function requireShopDevice(
  req: { tenant?: { organizationId?: string; correlationId?: string }; header: (name: string) => string | undefined; body?: { deviceId?: string } },
  res: { status: (code: number) => { json: (body: unknown) => void } },
  deviceId: string
) {
  const organizationId = req.tenant?.organizationId;
  if (!organizationId || !deviceId) {
    res.status(401).json({
      error: 'DEVICE_NOT_IN_SHOP',
      message: 'Register or join this medical shop before syncing.',
      correlationId: req.tenant?.correlationId,
    });
    return false;
  }
  const ok = await deviceBelongsToOrg(organizationId, deviceId);
  if (!ok) {
    res.status(403).json({
      error: 'DEVICE_NOT_IN_SHOP',
      message: 'This device is not linked to that medical shop. Join with the shop code first.',
      correlationId: req.tenant?.correlationId,
    });
    return false;
  }
  return true;
}

syncRouter.post('/push', requireTenant, async (req, res) => {
  const parsed = pushSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', details: parsed.error.flatten() });
  }

  const organizationId = req.tenant!.organizationId!;
  if (!(await requireShopDevice(req, res, parsed.data.deviceId))) return;
  const results = await pushOperations(organizationId, parsed.data.deviceId, parsed.data.operations);

  res.json({
    ok: true,
    organizationId,
    deviceId: parsed.data.deviceId,
    results,
    correlationId: req.tenant?.correlationId,
  });
});

syncRouter.get('/pull', requireTenant, async (req, res) => {
  const cursor = Number(req.query.cursor || 0);
  const deviceId = String(req.header('x-device-id') || '');
  const organizationId = req.tenant!.organizationId!;
  if (!(await requireShopDevice(req, res, deviceId))) return;
  const page = await pullChanges(organizationId, Number.isFinite(cursor) ? cursor : 0, deviceId);

  res.json({
    ok: true,
    cursor,
    nextCursor: page.nextCursor,
    hasMore: page.hasMore,
    changes: page.changes,
    correlationId: req.tenant?.correlationId,
  });
});

syncRouter.get('/status', requireTenant, async (req, res) => {
  const organizationId = req.tenant!.organizationId!;
  const status = await syncStatus(organizationId);
  res.json({
    organizationId,
    ...status,
    policy: {
      offlineSales: 'append_only_operation_log',
      stock: 'applied_on_each_device_by_batch_number',
      note: 'The first operation_id wins. A later copy of the same bill is ignored.',
    },
  });
});
