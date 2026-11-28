import { Router } from 'express';
import { z } from 'zod';
import { adapters } from '../adapters';
import { requireTenant } from '../middleware/tenant';

export const notificationsRouter = Router();

notificationsRouter.post('/send', requireTenant, async (req, res) => {
  const body = z
    .object({
      channel: z.enum(['whatsapp', 'sms', 'email']),
      to: z.string().min(5),
      body: z.string().optional(),
      subject: z.string().optional(),
      templateKey: z.string().optional(),
    })
    .safeParse(req.body);

  if (!body.success) {
    return res.status(400).json({ error: 'VALIDATION_ERROR', details: body.error.flatten() });
  }

  const { channel, to } = body.data;
  let result;
  if (channel === 'whatsapp') {
    result = await adapters.whatsapp.sendText({
      to,
      body: body.data.body || '',
      templateKey: body.data.templateKey,
    });
  } else if (channel === 'sms') {
    result = await adapters.sms.send({ to, body: body.data.body || '' });
  } else {
    result = await adapters.email.send({
      to,
      subject: body.data.subject || 'Medical Store Manager',
      html: body.data.body || '',
    });
  }

  // TODO: persist notification_jobs row + retry worker
  res.status(result.ok ? 202 : 502).json({
    ok: result.ok,
    providerMessageId: result.providerMessageId,
    error: result.error,
    note: 'Queued via stub adapter — replace with WhatsApp Business API / SMS gateway',
  });
});

notificationsRouter.post('/webhooks/test', requireTenant, async (req, res) => {
  res.status(501).json({
    error: 'NOT_IMPLEMENTED',
    message: 'Sign payload with WEBHOOK_SIGNING_SECRET and POST to tenant webhook URLs',
    sampleEvent: {
      type: 'sale.posted',
      organizationId: req.tenant?.organizationId,
      data: req.body,
    },
  });
});
