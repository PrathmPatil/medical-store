import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { config } from './config';
import { attachTenantContext } from './middleware/tenant';
import { healthRouter } from './routes/health';
import { authRouter } from './routes/auth';
import { organizationsRouter } from './routes/organizations';
import { syncRouter } from './routes/sync';
import { notificationsRouter } from './routes/notifications';
import { domainRouter } from './routes/domain';
import { ownerRouter } from './routes/owner';
import { initCloudStore, usesPostgres } from './cloudStore';

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(attachTenantContext);

app.use(healthRouter);
app.use('/api/v1/auth', authRouter);
app.use('/api/v1/organizations', organizationsRouter);
app.use('/api/v1/sync', syncRouter);
app.use('/api/v1/owner', ownerRouter);
app.use('/api/v1/notifications', notificationsRouter);
app.use('/api/v1', domainRouter);

app.get('/api/v1', (_req, res) => {
  res.json({
    name: 'Medical Store Manager SaaS API',
    version: 'v1',
    status: 'running',
    docs: '/openapi/openapi.yaml',
    health: '/health',
  });
});

app.use('/openapi', express.static(path.join(__dirname, '../openapi')));

async function main() {
  await initCloudStore();
  app.listen(config.port, '0.0.0.0', () => {
    const engine = usesPostgres() ? 'postgres' : 'sqlite';
    console.log(`MSM SaaS API listening on 0.0.0.0:${config.port} (${engine})`);
    console.log(`Health: http://localhost:${config.port}/health`);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
