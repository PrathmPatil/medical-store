# Medical Store Manager — Testing Guide

**Audience:** QA / UAT testers, shop pilot staff  
**Apps under test:** Windows desktop + mobile (Android/iOS)  
**Companion docs:** `Business-Pitch.md`, `Application-Guide.md`, **`E2E-Test-Cases.md`** (full end-to-end journeys)

Use this document to **set roles**, **seed priority data**, and **run feature tests** with clear pass/fail steps.

---

## 1. Tester mission

| Goal | Done when |
| --- | --- |
| Prove core commerce | Sale reduces stock; purchase increases stock & supplier balance |
| Prove safety | Expired / quarantined batches cannot be sold |
| Prove roles | Each role only sees allowed screens / actions |
| Prove offline | Billing works with network off |
| Prove OCR path | Scan invoice → edit → purchase (or manual lines without API key) |
| Prove portals | Supplier sees own data only; rider can close a job |

---

## 2. Roles to create (test matrix)

### 2.1 Built-in accounts (already seeded)

| Username | Password | Role | Portal | Must test |
| --- | --- | --- | --- | --- |
| `admin` | `admin123` | Administrator | Admin Console | Yes — full suite |
| `shop` | `shop123` | Medical Shop | Shop | Yes — POS / returns |
| `delivery` | `delivery123` | Delivery | Delivery | Yes — job lifecycle |

**First action:** Admin → Settings → Change passwords for pilot environments.

### 2.2 Accounts Admin must create before UAT

Create under **Settings → Users** (Admin only):

| Suggested username | Role | Link to supplier? | Priority | Why |
| --- | --- | --- | --- | --- |
| `pharma1` | Pharmacist | No | P1 | FEFO / quarantine sell blocks |
| `inv1` | Inventory Manager | No | P1 | PO, stocktake, Scan invoice |
| `acc1` | Accountant | No | P1 | Reports access only |
| `sup1` | Supplier | **Yes** → supplier “Demo Pharma Dist.” | P1 | Portal isolation |
| `sup2` | Supplier | **Yes** → second supplier | P2 | Prove supplier A cannot see B |

Password rule: at least 4 characters (app rule). Use a shared test password only in non-production.

### 2.3 Role × feature access (what to verify)

| Feature | Admin | Shop | Pharmacist | Inventory | Accountant | Supplier | Delivery |
| --- | --- | --- | --- | --- | --- | --- | --- |
| POS Billing | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| Medicines view | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| Suppliers / payments | ✓ | — | — | — | — | Own view | — |
| Purchases (GRN) | ✓ | — | — | via Scan / PO | — | Own list | — |
| Scan invoice | ✓ | — | — | ✓ | — | — | — |
| Purchase orders | ✓ | — | — | ✓ | — | — | — |
| Stocktake | ✓ | — | — | ✓ | — | — | — |
| Reports | ✓ | — | — | — | ✓ | — | — |
| Settings / users | ✓ | — | — | — | — | — | — |
| Create shop delivery | ✓ | ✓ | ✓ | ✓ | ✓ | B2B own | — |
| Accept / deliver job | — | — | — | — | — | — | ✓ |
| Chat | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

**Fail if:** a role can open a forbidden screen or mutate forbidden data.

---

## 3. Data priority (seed order)

Seed **in this order**. Lower priority can wait; higher must exist before related tests.

### Priority P0 — blockers (create first)

| # | Data | Who creates | Minimum fields | Used by |
| --- | --- | --- | --- | --- |
| 1 | Shop profile | Admin → Settings | Name, address, phone, tax %, WhatsApp | Invoices, chat WhatsApp |
| 2 | Supplier **Demo Pharma Dist.** | Admin → Suppliers | Name, phone, GSTIN optional | Purchases, supplier user, OCR |
| 3 | Medicines (3+) | Admin / Inventory | Name, unit, reorder level | POS, stock, OCR match |
| 4 | Batches with stock | Admin (Purchase or medicine detail) | Batch no, expiry (future), qty, MRP, purchase price | POS FEFO |
| 5 | Retail customer | Shop / Admin | Name, phone, address | Billing, delivery |
| 6 | Users `inv1`, `pharma1`, `acc1`, `sup1` | Admin | Role + supplier link for `sup1` | Role tests |

### Priority P1 — core UAT

| # | Data | Notes |
| --- | --- | --- |
| 7 | One **near-expiry** batch (within alert days) | Alerts + FEFO preference |
| 8 | One **expired** batch (qty > 0) | Must **not** sell |
| 9 | One **quarantined** batch | Must **not** sell |
| 10 | Open supplier balance (unpaid purchase) | Payables + supplier Balance |
| 11 | At least one completed sale | Returns + reports |
| 12 | One pending delivery job | Delivery portal |

### Priority P2 — extended

| # | Data | Notes |
| --- | --- | --- |
| 13 | Second supplier + `sup2` | Isolation test |
| 14 | Purchase order (draft → receive) | Inventory flow |
| 15 | Stocktake session | Variance post |
| 16 | OCR API settings (optional) | Scan invoice auto-extract |
| 17 | Cloud sync URL (optional) | Online/offline banner + outbox |

### Sample seed recipe (fast)

| Medicine | Batch | Expiry | Qty | Purchase ₹ | MRP ₹ | Status |
| --- | --- | --- | --- | --- | --- | --- |
| Amoxicillin 500 | AMX-A1 | +12 months | 100 | 80 | 120 | ok |
| Paracetamol 650 | PCM-B1 | +45 days | 40 | 20 | 35 | ok (near expiry) |
| Cetirizine 10 | CET-X | −10 days | 10 | 8 | 15 | ok but **expired date** |
| Ibuprofen 400 | IBU-Q | +6 months | 25 | 30 | 50 | **quarantined** |

---

## 4. Environment & login steps

### Desktop
1. Run `npm run dev` (or installed EXE).  
2. Login screen → enter username / password.  
3. Confirm landing portal matches role (Admin `/`, Shop `/shop`, Supplier `/supplier`, Delivery `/delivery`).

### Mobile
1. Open Medical Store Manager app.  
2. Login with same role accounts.  
3. Confirm portal routes: `/(admin)`, `/(shop)`, `/(supplier)`, `/(delivery)`.

### Offline check
1. Disconnect Wi‑Fi / Ethernet.  
2. As `shop`, complete a sale.  
3. **Pass:** sale succeeds; connectivity banner shows offline.  
4. Reconnect; if cloud enabled, observe sync attempt (Admin).

---

## 5. Feature test cases (steps)

Mark each: **Pass / Fail / Blocked**. File bugs with role, steps, expected vs actual.

### TC-01 Login & role routing — P0
1. Login `admin` → Admin Console.  
2. Logout → `shop` → Shop workspace.  
3. Logout → `delivery` → Delivery portal.  
4. Login disabled user (Admin deactivates `shop` temporarily) → must fail.  
**Pass:** Correct portal each time; disabled user blocked.

### TC-02 Medicine & batch — P0
1. As Admin: Medicines → create “Amoxicillin 500”.  
2. Open detail → add batch `AMX-A1`, future expiry, qty 100.  
3. Dashboard / Alerts reflect stock.  
**Pass:** Medicine searchable; stock visible in POS.

### TC-03 Purchase (manual GRN) — P0
1. Admin → Purchases → New purchase.  
2. Supplier Demo Pharma Dist.; line Amoxicillin; qty 50; prices set; paid 0.  
3. Confirm.  
**Pass:** Purchase listed; batch qty +50; supplier balance increases by due amount.

### TC-04 Scan invoice (OCR or manual) — P1
1. Admin Settings → set OCR keys **or leave empty**.  
2. Purchases → **Scan invoice** (or Inventory → Scan invoice).  
3. Pick image.  
4. If OCR key set: draft fields appear; else enter dealer + lines manually.  
5. Confirm → Purchase.  
**Pass:** Purchase created; stock up; audit / notes mention OCR import; Settings shows masked encrypted key (not full `sk-`).

### TC-05 POS sale + FEFO — P0
1. As `shop`: Billing → search Paracetamol → pick batch.  
2. Qty 2 → complete sale (cash).  
**Pass:** Invoice created; batch qty −2; cannot pick expired/quarantined batches.

### TC-06 Sell block (safety) — P0
1. Attempt to sell Cetirizine expired batch.  
2. Attempt to sell Ibuprofen quarantined batch.  
**Pass:** Both blocked with clear error; stock unchanged.

### TC-07 Sale return — P1
1. As `shop`: Returns → select today’s invoice → return qty 1.  
2. Save credit note.  
**Pass:** Credit note created; stock restored **or** quarantined per Settings `return_quarantine`.

### TC-08 Purchase order → receive — P1
1. As `inv1`: Purchase orders → create PO with 1+ lines.  
2. Receive quantities.  
**Pass:** PO received; batches updated; ledger movement purchase/receive style.

### TC-09 Stocktake — P1
1. As `inv1`: Stocktake → new count → enter counted qty ≠ book.  
2. Post.  
**Pass:** Variance adjusts batch qty; stock ledger entry exists.

### TC-10 Supplier payment & portal — P1
1. Admin → Suppliers → record payment against Demo Pharma Dist.  
2. Logout → `sup1` → Balance / Purchases.  
**Pass:** Payment visible; `sup1` does **not** see other suppliers’ data.

### TC-11 Delivery lifecycle — P1
1. As `shop`/`admin`: Deliveries → place job for customer; assign rider if available.  
2. As `delivery`: Accept → Mark delivered (or failed + reason).  
**Pass:** Status transitions correct; dashboard counts update.

### TC-12 Chat + WhatsApp — P2
1. As Admin: open Chat with supplier peer; send message.  
2. Optional: Send on WhatsApp (needs phones in Settings / supplier).  
**Pass:** Message stored locally; WhatsApp opens when configured.

### TC-13 Reports — P1
1. As `acc1` or Admin: Reports → date range covering test sales/purchases.  
2. Check sales trend, stock valuation, purchase summary, profit.  
**Pass:** Numbers move with test data; `shop` user **cannot** open full reports.

### TC-14 Settings & secret key — P1
1. Admin → Settings → paste OCR API key → Save.  
2. Reload Settings.  
**Pass:** Field shows `••••••••` + last 4 only; DB value not plain `sk-` (encrypted). Clearing field removes key.

### TC-15 Backup / restore (desktop) — P2
1. Admin → Backup export.  
2. On a safe copy only: restore and confirm data.  
**Pass:** Export produces files; restore warned as destructive.

### TC-16 Mobile parity smoke — P1
Repeat TC-01, TC-05, TC-04 (camera/gallery), TC-11 on mobile with same roles.  
**Pass:** Same business outcome; UI may differ (share vs print).

---

## 6. Suggested test schedule

| Day | Focus | Roles | Priority |
| --- | --- | --- | --- |
| Day 1 | Seed P0 data + TC-01…05 | Admin, Shop | P0 |
| Day 2 | Purchasing, OCR, PO, stocktake | Admin, Inventory | P0–P1 |
| Day 3 | Returns, safety blocks, reports | Shop, Pharmacist, Accountant | P0–P1 |
| Day 4 | Supplier + Delivery portals | Supplier, Delivery | P1 |
| Day 5 | Offline, mobile smoke, secrets, backup | Admin + all | P1–P2 |

---

## 7. Bug report template

```text
Title:
App: Desktop / Mobile
Build / version:
Role / username:
Priority: P0 / P1 / P2
Steps:
1.
2.
Expected:
Actual:
Data used (medicine / batch / invoice):
Screenshot / logs:
```

---

## 8. Exit criteria (UAT sign-off)

| Criterion | Required |
| --- | --- |
| All **P0** cases Pass | Yes |
| All **P1** cases Pass or waived in writing | Yes |
| No open P0 bugs | Yes |
| Role matrix spot-checked for Admin, Shop, Inventory, Supplier, Delivery | Yes |
| Offline sale verified | Yes |
| OCR key not visible in plain text in Settings | Yes |
| Owner / pilot lead signature | Yes |

**Sign-off**

| Name | Role | Date | Result |
| --- | --- | --- | --- |
| | Tester | | |
| | Shop owner | | |

---

## 9. Quick reference — default logins

| User | Pass | Portal |
| --- | --- | --- |
| `admin` | `admin123` | Admin |
| `shop` | `shop123` | Shop |
| `delivery` | `delivery123` | Delivery |

Create `inv1`, `pharma1`, `acc1`, `sup1` before full UAT (section 2.2).
