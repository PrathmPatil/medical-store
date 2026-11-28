import { Router } from 'express';
import { requireTenant } from '../middleware/tenant';

/**
 * Placeholder domain routers matching blueprint REST outline.
 * Each returns 501 until Phase 2–4 implementations land.
 */
export const domainRouter = Router();

function notImplemented(feature: string) {
  return (_req: unknown, res: { status: (n: number) => { json: (b: unknown) => void } }) => {
    res.status(501).json({
      error: 'NOT_IMPLEMENTED',
      feature,
      message: `${feature} route scaffolded for OpenAPI / client generation`,
    });
  };
}

domainRouter.use(requireTenant);

domainRouter.get('/items', notImplemented('catalog.list'));
domainRouter.post('/items', notImplemented('catalog.create'));
domainRouter.post('/items/import', notImplemented('catalog.import'));

domainRouter.get('/stock/balances', notImplemented('stock.balances'));
domainRouter.get('/stock/ledger', notImplemented('stock.ledger'));
domainRouter.get('/stock/alerts', notImplemented('stock.alerts'));
domainRouter.post('/stock/adjustments', notImplemented('stock.adjust'));
domainRouter.post('/stock/transfers', notImplemented('stock.transfers'));

domainRouter.post('/purchase-orders', notImplemented('procurement.po'));
domainRouter.post('/goods-receipts', notImplemented('procurement.grn'));
domainRouter.post('/supplier-invoices', notImplemented('procurement.invoice'));
domainRouter.post('/supplier-payments', notImplemented('procurement.payment'));

domainRouter.post('/sales/preview', notImplemented('pos.preview'));
domainRouter.post('/sales', notImplemented('pos.create'));
domainRouter.get('/sales', notImplemented('pos.list'));
domainRouter.get('/sales/:id/receipt', notImplemented('pos.receipt'));
domainRouter.post('/sales/:id/returns', notImplemented('returns.create'));
domainRouter.post('/returns/:id/approve', notImplemented('returns.approve'));

domainRouter.post('/deliveries', notImplemented('delivery.create'));
domainRouter.post('/deliveries/:id/assign', notImplemented('delivery.assign'));
domainRouter.post('/deliveries/:id/events', notImplemented('delivery.events'));

domainRouter.get('/reports/sales', notImplemented('reports.sales'));
domainRouter.get('/reports/stock-value', notImplemented('reports.stockValue'));
domainRouter.get('/reports/expiry', notImplemented('reports.expiry'));
domainRouter.get('/reports/payables', notImplemented('reports.payables'));

domainRouter.get('/plans', notImplemented('saas.plans'));
domainRouter.post('/subscriptions', notImplemented('saas.subscriptions'));
domainRouter.post('/support-access-grants', notImplemented('saas.supportAccess'));

domainRouter.post('/prescriptions', notImplemented('prescriptions.create'));
domainRouter.post('/payments/intents', notImplemented('payments.createIntent'));
domainRouter.get('/hospital/encounters', notImplemented('hospital.encounters'));
