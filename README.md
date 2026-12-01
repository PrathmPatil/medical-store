# Medical Store Manager

Desktop pharmacy management app built with **Electron + React + Vite + TypeScript + SQLite**.

## Run in development

```bash
npm install
npm run electron:dev
```

**Platform owner login:** `owner` / `owner123` (change on first use). Shop staff are created by the owner — not seeded.

## Share the app (other PCs)

```bash
npm run share
```

Copy files from the `share/` folder:

1. **Best for most people:** `MedicalStoreManager-Setup-1.0.0.exe` — run the installer, then open Medical Store Manager from the desktop shortcut.
2. **If Windows blocks the installer:** send `Medical Store Manager-1.0.0-win.zip`. On the other PC unzip it and run `Medical Store Manager.exe` inside the folder. Keep the whole folder together.

The app is unsigned, so Windows may show SmartScreen. Choose **More info → Run anyway**. Right-click the file → **Properties** → tick **Unblock** if present.

Do **not** copy the project source or `npx electron` commands. Recipients do not need Node.js.

## Modules included

- Auth with Admin / shop / pharmacist / inventory / accountant / supplier / delivery roles
- Medicines + batch inventory (FEFO, quarantine, stock ledger)
- Suppliers, purchase orders → receive, supplier returns, payments
- POS billing (park cart, split pay, void), GST, print invoice
- Customers, sale returns, stocktake, deliveries + POD
- Low-stock / expiry / margin reports
- Settings, users, dual-DB backup/restore, audit log
- **Cloud sync prep** (Settings → Cloud): local outbox + optional SaaS API bridge

## SaaS scaffold (optional, Phase 1+)

Cloud foundation lives under `saas/` — not required to run the desktop shop.

```bash
npm run saas:up        # Postgres + Redis + MinIO + Mailpit
npm run saas:install
npm run saas:migrate
npm run saas:dev       # API http://localhost:8080
```

See [saas/README.md](saas/README.md) and [docs/Blueprint-Remaining-SaaS.md](docs/Blueprint-Remaining-SaaS.md).
