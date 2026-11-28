# Blueprint vs Current App — Gap Analysis

**Source:** Medical Store Manager SaaS Architecture Blueprint (v1.0, 14 Oct 2026)  
**Current product:** Windows Electron + SQLite desktop (offline single-PC)  
**Date of review:** 15 Oct 2026

This document maps every blueprint module to what exists today, what was added in this pass, and what remains a SaaS/cloud roadmap item.

---

## Legend

| Status | Meaning |
| --- | --- |
| Covered | Present in the current desktop app |
| Partial | Present but thinner than the blueprint |
| Added now | Implemented in this completion pass (desktop-feasible) |
| Deferred (SaaS) | Needs cloud tenant model, PostgreSQL, sync APIs, or multi-branch — Phase 1+ |

---

## 1. SaaS platform and tenant administration

| Requirement | Status |
| --- | --- |
| Multi-tenant organizations | Deferred (SaaS) |
| Branch / store setup | Deferred (SaaS) |
| Subscription plans, trials, entitlements | Deferred (SaaS) |
| Feature flags, support access, retention | Deferred (SaaS) |
| Shop profile / invoice prefixes / tax | Covered (Settings) |
| Dual DB backup / restore | Covered |

**Note:** The blueprint’s “tenant” is one organization. Today each PC install is one isolated shop. That matches Starter packaging for one pharmacy, not Multi-Branch/Enterprise.

---

## 2. Identity, RBAC and users

| Requirement | Status |
| --- | --- |
| Secure login + password hashing | Covered |
| Roles: Admin, Shop, Supplier, Delivery | Covered |
| Supplier linked to one supplier; delivery sees assigned jobs | Covered |
| Role templates: Pharmacist, Inventory Manager, Accountant, Auditor | Deferred (SaaS) / Partial (Admin covers purchase+reports) |
| Configurable permissions matrix | Deferred (SaaS) |
| MFA, device sessions, password reset email | Deferred (SaaS) |
| Account disablement | Covered |
| Admin password change / must-change flag | Covered / Partial |

---

## 3. Medicine catalog

| Requirement | Status |
| --- | --- |
| Name, generic, manufacturer, category, HSN, barcode, unit, reorder | Covered |
| Strength, dosage form, pack size, aliases | Partial (use name/generic/unit fields) |
| Cold-chain / storage temperature | Deferred |
| Import templates / CSV import | Added now |
| Duplicate detection on import | Added now (name+barcode) |
| Distributor invoice line-to-SKU mapping | Deferred |
| Scheduled/high-risk medicine flags | Deferred (needs legal review) |

---

## 4. Inventory and batch ledger

| Requirement | Status |
| --- | --- |
| Stock by medicine + batch + expiry | Covered |
| Append-only stock ledger | Added now |
| On-hand / reserved / quarantined balances | Partial — quarantine status Added now; reserved deferred |
| FEFO batch ordering in search | Covered / strengthened |
| Expired-batch hard block at sale | Added now |
| Near-expiry alerts | Covered |
| Quarantine / recall can’t sell | Added now |
| Cycle counts / physical reconciliation | Deferred |
| Inter-branch transfers | Deferred (SaaS) |
| Stock adjustment with reason | Added now |

---

## 5. Procurement and suppliers

| Requirement | Status |
| --- | --- |
| Supplier directory + balance | Covered |
| Direct purchase (goods-in) posting stock | Covered |
| Supplier payments | Covered |
| Supplier portal (own purchases, balance, chat) | Covered |
| Formal PO → goods receipt → invoice workflow | Deferred |
| Schemes / bonus / landed cost | Deferred |
| Payable aging report | Partial (balance only) |
| Supplier returns | Deferred |
| CSV/Excel supplier imports | Deferred |

---

## 6. POS, sales and dispensing

| Requirement | Status |
| --- | --- |
| Fast search POS, customer, tax, discount, invoice | Covered |
| Batch FEFO preference | Covered / strengthened |
| Revalidate stock/expiry at commit | Added now (expiry + quarantine) |
| Cash / card / other method tracking | Covered |
| UPI gateway integration | Deferred |
| Parked carts | Deferred |
| Payment split | Deferred |
| Posted bill immutable / void-reversal docs | Partial (no void; returns only) |
| Offline sale with sync operation IDs | Partial (local `operation_id` + `sync_outbox`; cloud processor scaffold) |
| Prescription-linked dispensing | Deferred |

---

## 7. Customers, prescriptions and returns

| Requirement | Status |
| --- | --- |
| Customer profile + purchase history | Covered |
| Return against bill with qty cap | Covered |
| Credit notes | Covered |
| Prescription files / verification | Deferred |
| Loyalty / credit accounts | Deferred |
| Quarantine on returned stock (policy) | Partial — returns restock today; quarantine is manual |

---

## 8. Delivery and fulfilment

| Requirement | Status |
| --- | --- |
| Create from shop / supplier, assign rider | Covered |
| Simple statuses pending / out / delivered / cancelled | Covered |
| Richer statuses (assigned, accepted, picked, failed, returned) | Added now |
| Proof of delivery / failure reason | Added now |
| Rider sees only own / unassigned pending | Covered |
| Supplier deliveries separate from shop stock | Covered |

---

## 9. Chat, notifications and integrations

| Requirement | Status |
| --- | --- |
| In-app chat with unread | Covered |
| Open WhatsApp client (`wa.me`) | Covered |
| WhatsApp Business API send + delivery status | Deferred |
| Email / SMS adapters | Deferred |
| Versioned REST API + webhooks | Deferred (Electron IPC only) |

---

## 10. Reporting and intelligence

| Requirement | Status |
| --- | --- |
| Sales trend, top medicines, stock value, purchases, profit | Covered |
| Expiry exposure report | Added now |
| SKU/batch margin report | Added now |
| Slow-moving / stockout rate / reorder suggestions | Deferred |
| Branch comparison | Deferred (SaaS) |
| Controlled exports | Partial (backup only) |

---

## 11. Offline-first synchronization

| Requirement | Status |
| --- | --- |
| Works offline on one PC | Covered (entirely local) |
| Cloud authoritative + local outbox sync | Partial (desktop outbox + `/sync/push` scaffold) |
| Conflict accepted/rejected/review | Partial (status enums + `review_required` responses) |
| Backup ≠ sync (documented) | Covered in Application Guide |

---

## 12. Security and operations

| Requirement | Status |
| --- | --- |
| Password hashing | Covered |
| Audit log for sensitive actions | Added now |
| TLS / cloud monitoring / MFA | Deferred (SaaS) |
| Encrypted local DB | Deferred |
| Legal/tax/privacy specialist review | Outside engineering (blueprint caveat) |

---

## 13. Architecture (Section 5)

| Blueprint | Current |
| --- | --- |
| React + TypeScript | Covered |
| NestJS/Express + PostgreSQL | Deferred — Electron main process + SQLite |
| Redis queue / S3 | Deferred |
| Docker / CI/CD SaaS deploy | Deferred |
| Modular monolith APIs | Deferred — IPC channels |

---

## 14. Roadmap alignment

| Phase | Blueprint | This product |
| --- | --- | --- |
| Phase 0 Discovery | Map screens, DBs, roles | Done (`Application-Guide.md` + this gap doc) |
| Phase 1 SaaS foundation | Tenants, RBAC, CI/CD | Deferred |
| Phase 2 Catalog & inventory | Ledger, quarantine, alerts | Desktop core Added now / Covered |
| Phase 3 POS & finance | Sales, returns, payables | Mostly Covered; void/PO deferred |
| Phase 4 Portals & offline | Portals, chat, sync | Portals/chat Covered; sync Deferred |
| Phase 5 Intelligence/integrations | Analytics, APIs | Partial reports Added now |
| Phase 6 Hardening | Load/DR/pilots | Ongoing for desktop share builds |

---

## 15. Decisions still open (Blueprint §13)

These are product choices, not code gaps:

1. First market: independent retail only (current) vs multi-branch later.
2. India tax/pharmacy compliance review before any “regulated” claims.
3. Offline policy is single-PC local (no multi-device stock risk today).
4. Supplier portal scope: view purchases/balance/chat/deliveries (current) vs PO submission.
5. Payments remain manual records (no gateway).
6. No hospital OPD/IPD in v1.

---

## Summary

| Category | Count (approx.) |
| --- | --- |
| Already covered | Retail POS, stock, suppliers, returns, portals, chat, backup |
| Completed in this pass | Ledger, FEFO block, quarantine, CSV import, delivery POD, audit, expiry/margin reports |
| Deferred to SaaS rebuild | Live multi-tenant, branches, sync processors, MFA, prescriptions, WhatsApp API, subscriptions (scaffold under `saas/` + Settings Cloud) |

The desktop app is a strong **Starter / single-pharmacy** product. The blueprint’s **Multi-Branch / Enterprise / Offline Sync** layers are a separate cloud product, not missing screens to bolt onto Electron IPC alone.
