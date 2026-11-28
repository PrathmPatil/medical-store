# Remaining blueprint items (true SaaS / cloud)

Desktop retail-core is complete offline. Items below need a hosted multi-tenant backend. A **scaffold** is now in the repo so Phase 1+ work has a place to land — it is not a production cloud product yet.

## Scaffold already prepared

| Piece | Location | Status |
| --- | --- | --- |
| Docker: Postgres, Redis, MinIO, Mailpit | `saas/docker-compose.yml` | Ready to run locally |
| Tenant / branch / sync / flags SQL | `saas/db/migrations/` | Schema only |
| Express API + tenant middleware | `saas/src/` | Routes stubbed |
| Sync push / pull / status contracts | `saas/src/routes/sync.ts` + OpenAPI | Accepts push → `review_required` |
| WhatsApp / email / SMS / payment / S3 adapters | `saas/src/adapters/` | Stub implementations |
| OpenAPI | `saas/openapi/openapi.yaml` | Contract draft |
| Desktop outbox + feature flags + device id | `electron/db.ts` (`migrateSaasPrepExtensions`), `electron/cloud.ts` | Local tables + bridge |
| Settings → Cloud sync UI | `src/pages/SettingsPage.tsx` | Enable URL, push/pull |
| Sale create / void → outbox | `electron/ipc.ts` | Enqueues when tables exist |

### Offline / online behaviour

| Mode | What happens |
| --- | --- |
| **Offline** | POS, stock, returns, deliveries, local chat keep working. Sales/chat/audit queue in `sync_outbox`. Messaging stays local. |
| **Goes online** | Auto cycle: backup pending tasks + audit logs → push outbox → pull → start cloud messaging. |
| **Online** | Top bar shows messaging active; new chat sends flush quickly when the API is reachable. |

Enable sync under **Settings → Cloud sync**. The app probes `/health` every 15s.

### How to exercise the bridge

```bash
npm run saas:up
npm run saas:install && npm run saas:migrate && npm run saas:dev
```

In the desktop app (admin): **Settings → Cloud sync** → API `http://localhost:8080` → enable → Save. Work offline, then bring the API up (or click **Sync now**) to backup queues and start messaging.

## Still deferred (real cloud work)

| Item | Why still deferred |
| --- | --- |
| Multi-tenant organizations / subscriptions / live feature flags | Needs billing + entitlement service on Postgres |
| Branches / stores / inter-branch transfers | Needs multi-location stock + sync processors |
| MFA, email password reset, device sessions | Needs identity + SMTP (Mailpit stub only today) |
| Live WhatsApp Business / SMS / payment gateway | Needs provider accounts; adapters are stubs |
| Idempotent sync workers + conflict UI | Push returns `review_required` until processors exist |
| Versioned REST for admin PWA + signed webhooks | Hosted API + secrets rotation |
| Prescription vault / clinical verification | Regulated; secure object storage + workflows |
| Hospital OPD/IPD / MRN | Separate product scope |
| Production CI/CD, TLS, monitoring | Ops beyond local Docker |

## Desktop coverage (unchanged)

Expanded catalog, role templates, park/split/void POS, stocktake, PO→receive, supplier returns, payables aging, slow-moving, reorder suggestions, CSV exports, return quarantine, audit, ledger, FEFO/quarantine blocks, delivery POD — all work fully offline without `saas/`.
