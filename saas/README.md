# Medical Store Manager — SaaS API

Local cloud ledger for the pharmacy. Desktop and mobile stay offline-first on their own SQLite files. This API is the only shared copy, stored in `saas/data/cloud.db` (Node's built-in SQLite). Postgres migrations in `db/migrations/` stay for a later hosted database; they are not required to sync.

## What is included

| Piece | Path |
| --- | --- |
| Docker: Postgres 16, Redis 7, MinIO, Mailpit | `docker-compose.yml` |
| SQL migrations (tenants, branches, sync, flags) | `db/migrations/` |
| Express API (auth, orgs, sync push/pull, notifications stubs) | `src/` |
| Provider adapters (WhatsApp / email / SMS / payment / S3 stubs) | `src/adapters/` |
| OpenAPI contract | `openapi/openapi.yaml` |

Auth, organizations, notifications, and payment adapters are still stubs. Sync push and pull write the SQLite ledger.

## Online server

The API is ready for [Render](https://render.com) and the database for [Neon](https://neon.tech). `render.yaml` at the repo root is the Render service. Set `DATABASE_URL` to the Neon connection string. The desktop and mobile apps already send the same sync token that `render.yaml` sets.

Until that host is live, `CENTRAL_API_URL` in `electron/central.ts` and `medical-store-mobile/src/cloud/central.ts` stays on this computer. Replace both with the Render `https` address after the first deploy.

## Quick start

```bash
# From repo root — no Docker and no database account
npm run saas:install
npm run saas:dev         # API on http://localhost:8080
```

`GET /health` is 200 when `saas/data/cloud.db` is readable. Postgres is optional and unused by sync.

Health: `GET http://localhost:8080/health`  
OpenAPI: `http://localhost:8080/openapi/openapi.yaml`

Mailpit UI: `http://localhost:8025` · MinIO console: `http://localhost:9001`

## Desktop bridge

1. Run this API (`npm run saas:dev` from repo root).
2. On a shop PC, open the desktop app. It hosts sync itself at `127.0.0.1:8080`. Phones on that Wi-Fi find it. No address is typed. This keeps running after the developer computer is shut down.
3. Create a sale (enqueues `sale.create` to `sync_outbox`).
4. **Push outbox** / **Pull changes**.

A new `sale.create` is stored once and returned as `accepted`. The same `operationId` returns that same result. Pull returns other devices' changes and advances the cursor past this device's own rows. Bills match across shops by medicine name and batch number.

## Next phases (not in this scaffold)

1. Real JWT auth + MFA + password-reset email  
2. Conflict screen when a pulled line cannot match a local batch  
3. Subscription / feature-flag entitlement service  
4. Live WhatsApp Business / payment PSP adapters  
5. Multi-branch stock + inter-branch transfers  
6. Admin PWA against this OpenAPI  
