import { Router } from 'express';
import { config } from '../config';
import { adapters } from '../adapters';
import { cloudHealth } from '../cloudStore';

export const healthRouter = Router();

healthRouter.get('/health', async (_req, res) => {
  const db = await cloudHealth();
  res.status(db.ok ? 200 : 503).json({
    service: 'medical-store-saas-api',
    version: '0.2.0',
    database: db,
    features: config.features,
    providers: {
      whatsapp: adapters.whatsapp.name,
      email: adapters.email.name,
      sms: adapters.sms.name,
      payment: adapters.payment.name,
      storage: adapters.storage.name,
    },
  });
});
