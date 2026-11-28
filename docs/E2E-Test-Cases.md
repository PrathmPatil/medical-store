# Medical Store Manager — End-to-End Test Cases

**Scope:** Full business journeys across Admin, Shop, Inventory, Pharmacist, Accountant, Supplier, and Delivery portals (desktop; mobile noted where different).  
**Related:** [Testing Guide](./Testing-Guide.md) · [Application Guide](./Application-Guide.md) · [Business Pitch](./Business-Pitch.md)

**How to use**
- Run journeys in order where dependencies exist (E2E-01 before sales that need stock).
- Record **Pass / Fail / Blocked** per case; attach screenshots for Fail.
- Default logins: `admin`/`admin123`, `shop`/`shop123`, `delivery`/`delivery123`. Create `inv1`, `pharma1`, `acc1`, `sup1` as in Testing Guide §2.2.

---

## Legend

| Field | Meaning |
| --- | --- |
| **ID** | Unique E2E case id |
| **Priority** | P0 must-pass · P1 release · P2 extended |
| **Apps** | Desktop / Mobile / Both |
| **Actors** | Roles used in the journey |
| **Preconditions** | Data/state required before step 1 |

---

## E2E-01 — Fresh shop setup → first stock → first sale → print

| | |
| --- | --- |
| **Priority** | P0 |
| **Apps** | Both (print → share on mobile) |
| **Actors** | Admin → Shop |
| **Goal** | Prove empty shop can be configured and sell in one continuous path |

### Preconditions
- Fresh or clean test DB (or unused medicine names).
- Built-in `admin` and `shop` accounts work.

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Admin | Login `admin` / `admin123` | Lands on Admin Console dashboard |
| 2 | Admin | Settings → set shop name, address, phone, tax %, WhatsApp → Save | Settings saved; shop name appears in sidebar brand |
| 3 | Admin | Settings → Users → create `inv1` (inventory), `pharma1` (pharmacist), `acc1` (accountant) | Users appear in list; each can login later |
| 4 | Admin | Suppliers → create **Demo Pharma Dist.** with phone | Supplier in list; balance 0 |
| 5 | Admin | Medicines → create **Amoxicillin 500** (unit strip, reorder 10) | Medicine listed |
| 6 | Admin | Purchases → New purchase → Demo Pharma Dist. → line: Amoxicillin, batch `AMX-E2E-1`, expiry +12 months, qty 100, PP 80, MRP 120, tax as default, paid 0 → Save | Purchase invoice created; stock 100; supplier balance = purchase due |
| 7 | Admin | Logout | Login screen |
| 8 | Shop | Login `shop` / `shop123` | Shop workspace |
| 9 | Shop | POS Billing → search Amoxicillin → add batch `AMX-E2E-1` qty 2 → attach/create customer **Ravi Test** → complete sale (paid in full) | Invoice opens; stock becomes 98 |
| 10 | Shop | Sales → open that invoice → Print (desktop) / Share (mobile) | Document shows shop name, lines, totals |

### Pass criteria
- Stock 100 → 98; supplier unpaid balance > 0; invoice printable/shareable; no errors.

---

## E2E-02 — Scan invoice OCR → confirm purchase → sell from new batch

| | |
| --- | --- |
| **Priority** | P0 |
| **Apps** | Both |
| **Actors** | Admin (or Inventory) |
| **Goal** | Photo/file invoice becomes live stock that can be sold |

### Preconditions
- E2E-01 supplier exists (or recreate Demo Pharma Dist.).
- Optional: OCR API key in Settings (encrypted). If empty, enter lines manually after pick image.

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Admin | Settings → OCR base URL / key / model → Save → reopen Settings | Key shown masked (`••••` + last 4), not full `sk-` |
| 2 | Admin / Inv | Open **Scan invoice** | Page/screen loads |
| 3 | Admin / Inv | Pick invoice image (desktop file / mobile camera or gallery) | Image path saved; draft created (OCR or empty for manual) |
| 4 | Admin / Inv | Set dealer = Demo Pharma Dist. (or new name); edit lines: medicine, batch `OCR-01`, expiry, qty ≥ 1, purchase price ≥ 0 | All required fields valid |
| 5 | Admin / Inv | Confirm → Purchase | Redirect/list shows new purchase; `invoice_scans` status confirmed |
| 6 | Shop | POS → sell qty 1 from batch `OCR-01` | Sale succeeds; qty decreases by 1 |

### Pass criteria
- Purchase + stock + (if unpaid) supplier balance updated; sale consumes OCR batch; audit/notes mention OCR import when applicable.

### Fail if
- Confirm allowed with missing qty/price; plaintext API key visible after save; stock not increased.

---

## E2E-03 — FEFO & safety blocks (expired / quarantined)

| | |
| --- | --- |
| **Priority** | P0 |
| **Apps** | Both |
| **Actors** | Admin, Pharmacist (or Shop) |
| **Goal** | Dangerous stock cannot be sold; near-expiry preferred when multiple batches |

### Preconditions
- Medicine **Paracetamol 650** with:
  - Batch `PCM-NEAR`: expiry within alert days, qty 20, status ok  
  - Batch `PCM-EXP`: expiry in the past, qty 10, status ok  
  - Batch `PCM-QUA`: future expiry, qty 10, status **quarantined**

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Admin | Create medicine + three batches as above (purchase or detail upsert) | All three visible on medicine detail |
| 2 | Pharmacist | POS → search Paracetamol → open batch picker | `PCM-EXP` and `PCM-QUA` not sellable / blocked |
| 3 | Pharmacist | Add `PCM-NEAR` qty 1 → complete sale | Sale OK; `PCM-NEAR` qty 19 |
| 4 | Pharmacist | Attempt force-add expired or quarantined if UI allows typing | Hard error; stock unchanged |
| 5 | Any shop role | Alerts | Near-expiry / low-stock lists include relevant rows |

### Pass criteria
- Only sellable batches leave the shop; alerts reflect near-expiry.

---

## E2E-04 — Full purchase order cycle (raise → receive → sell)

| | |
| --- | --- |
| **Priority** | P1 |
| **Apps** | Both |
| **Actors** | Inventory → Shop |
| **Goal** | Planned inbound becomes sellable stock |

### Preconditions
- `inv1` inventory user; Demo Pharma Dist.; medicine **Cetirizine 10** (may have 0 stock).

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Inv | Login `inv1` → Purchase orders → Create PO for Demo Pharma Dist. with Cetirizine qty 50 | PO number created; status open/draft as designed |
| 2 | Inv | Open PO → Receive: batch `CET-PO-1`, expiry +8 months, qty 50, prices set | PO received; batch stock 50 |
| 3 | Shop | Sell Cetirizine qty 3 from `CET-PO-1` | Stock 47 |

### Pass criteria
- End stock matches receive − sold; no duplicate phantom batches unless same batch_no intentionally merged.

---

## E2E-05 — Stocktake corrects book stock

| | |
| --- | --- |
| **Priority** | P1 |
| **Apps** | Both |
| **Actors** | Inventory |
| **Goal** | Physical count posts variance to ledger and batch qty |

### Preconditions
- Batch `AMX-E2E-1` exists with known book qty (from E2E-01/02). Note **book_qty**.

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Inv | Stocktake → new session | Session created |
| 2 | Inv | Add line for `AMX-E2E-1`; counted qty = book_qty − 5 | Line saved |
| 3 | Inv | Post stocktake | Batch qty = book_qty − 5; stock ledger variance entry |
| 4 | Shop | POS shows updated available qty | Matches posted qty |

### Pass criteria
- Book stock equals counted qty after post; cannot sell more than new qty.

---

## E2E-06 — Sale → customer return → credit note → stock policy

| | |
| --- | --- |
| **Priority** | P0 |
| **Apps** | Both |
| **Actors** | Shop → Admin (check settings) |
| **Goal** | Return path is complete and respects quarantine setting |

### Preconditions
- Completed sale with ≥ 2 qty on one line (E2E-01). Note invoice no + batch.
- Know Settings `return_quarantine` (0 = restock sellable, 1 = quarantine).

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Shop | Returns → select invoice → return qty 1 + reason → Save | Credit note created |
| 2 | Shop | Sales / Returns list | Credit note linked to original sale |
| 3 | Admin | Medicine detail → that batch | If quarantine=0: sellable qty +1; if =1: returned qty not freely sellable / quarantined per design |
| 4 | Shop | Attempt return qty > remaining sold on line | Rejected |

### Pass criteria
- Credit note exists; stock policy honored; over-return blocked.

---

## E2E-07 — Supplier payable → payment → supplier portal verification

| | |
| --- | --- |
| **Priority** | P0 |
| **Apps** | Desktop (+ mobile supplier portal if available) |
| **Actors** | Admin → Supplier |
| **Goal** | Money owed and paid is visible only to the right supplier |

### Preconditions
- Unpaid purchase for Demo Pharma Dist. (balance > 0).
- User `sup1` linked to Demo Pharma Dist.; optional `sup2` on another supplier.

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Admin | Suppliers → Demo Pharma Dist. → note **balance_before** | Balance matches unpaid dues |
| 2 | Admin | Record payment (partial, e.g. half) method Cash/UPI + note | Balance decreases by paid amount |
| 3 | Supplier | Login `sup1` → Home / Purchases / Balance | Sees own purchases & payment; cannot post payments |
| 4 | Supplier | If `sup2` exists: login `sup2` | Does **not** see Demo Pharma Dist. invoices/balance |
| 5 | Admin | Chat → message `sup1` (optional WhatsApp) | Message stored; WhatsApp opens only if phones set |

### Pass criteria
- Balance math correct; portal isolation; supplier cannot mutate shop stock.

---

## E2E-08 — Shop home delivery end-to-end

| | |
| --- | --- |
| **Priority** | P0 |
| **Apps** | Both |
| **Actors** | Shop → Delivery |
| **Goal** | Bill-related parcel goes from place → accept → delivered |

### Preconditions
- Customer with phone + address (Ravi Test).
- `delivery` user active.

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Shop | After a sale (or independently) Deliveries → Place delivery for customer; assign `delivery` if UI allows | Job **Pending** |
| 2 | Delivery | Login → Dashboard shows pending count ≥ 1 | Counts accurate |
| 3 | Delivery | My deliveries → Accept job | Status **Accepted** / Out per design |
| 4 | Delivery | Mark **Delivered** (POD if prompted) | Status **Delivered**; dashboard delivered-today +1 |
| 5 | Shop/Admin | Deliveries list | Same job shows Delivered |

### Alternate (failure path) — P1
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 4b | Delivery | Mark **Failed** + reason | Status Failed; reason stored; not counted as delivered |

### Pass criteria
- Full status machine works; shop and rider see consistent status.

---

## E2E-09 — Supplier B2B delivery + same rider queue

| | |
| --- | --- |
| **Priority** | P1 |
| **Apps** | Both |
| **Actors** | Admin → Supplier → Delivery |
| **Goal** | Vendor can dispatch to clinic/store; rider sees both job kinds |

### Preconditions
- `sup1` linked; delivery user exists.

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Supplier | Login → Customers → add destination (clinic/store) with address | Customer saved |
| 2 | Supplier | Deliveries → Place delivery → assign rider if available | Pending supplier-kind job |
| 3 | Delivery | Job list shows shop + supplier jobs (kind labeled) | Both visible |
| 4 | Delivery | Accept → Deliver | Completed |
| 5 | Supplier | Delivery list | Shows Delivered |

### Pass criteria
- One rider queue; kinds distinguishable; supplier cannot see shop retail stock.

---

## E2E-10 — Park cart → resume → complete (desktop POS)

| | |
| --- | --- |
| **Priority** | P1 |
| **Apps** | Desktop (mobile if park supported) |
| **Actors** | Shop |
| **Goal** | Interrupted bill can be resumed without losing lines |

### Preconditions
- Sellable stock available.

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Shop | POS → add 2 lines → Park cart | Cart cleared/parked; park record exists |
| 2 | Shop | Resume parked cart | Lines restored |
| 3 | Shop | Complete sale | Invoice created; stock reduced for both lines |

### Pass criteria
- No duplicate stock deduction; parked cart not left sellable twice.

---

## E2E-11 — Void sale (admin/authorized) after mistaken bill

| | |
| --- | --- |
| **Priority** | P1 |
| **Apps** | Both where void exists |
| **Actors** | Shop → Admin |
| **Goal** | Void reverses stock and is audited |

### Preconditions
- Fresh sale completed; note invoice + batch qty_after_sale.

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Admin/Shop | Sales → open invoice → Void with reason (if role allows) | Sale voided |
| 2 | Admin | Medicine batch qty | Restored toward pre-sale qty |
| 3 | Admin | Audit / sales list | Void visible; cannot void twice |

### Pass criteria
- Stock restored; financials exclude voided sale from “good” revenue as designed.

---

## E2E-12 — Accountant reporting cycle after trading day

| | |
| --- | --- |
| **Priority** | P1 |
| **Apps** | Both |
| **Actors** | Shop (generate data) → Accountant |
| **Goal** | Reports reflect the day’s purchases, sales, returns |

### Preconditions
- Same-day: ≥1 purchase, ≥1 sale, optional return (E2E-01, 06, 07).
- User `acc1` accountant.

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Accountant | Login `acc1` → open Reports | Reports available; Settings **not** available |
| 2 | Accountant | Sales trend / top medicines for today | Non-zero if sales exist |
| 3 | Accountant | Stock valuation | Roughly matches sum of batch qty × cost/MRP per report definition |
| 4 | Accountant | Purchase summary & profit | Moves with purchases/sales |
| 5 | Accountant | Payables aging | Shows Demo Pharma Dist. if balance remains |
| 6 | Shop | Login `shop` → try open Reports deep finance | Denied / not in nav |

### Pass criteria
- Numbers coherent with known test invoices; role gate holds.

---

## E2E-13 — Offline trading day → online reconnect

| | |
| --- | --- |
| **Priority** | P0 |
| **Apps** | Both |
| **Actors** | Shop → Admin |
| **Goal** | Core commerce works offline; sync path safe when online |

### Preconditions
- Sellable stock; optional cloud sync enabled with API URL.

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Tester | Disconnect network | OS offline |
| 2 | Shop | Complete POS sale + open Medicines | Sale succeeds; banner Offline |
| 3 | Inv/Admin | Create purchase or scan with manual lines (no OCR call required) | Succeeds offline |
| 4 | Tester | Reconnect network | Banner Online / Syncing if cloud on |
| 5 | Admin | Settings → Cloud → Sync now (if enabled) | Outbox drains or shows clear error; app remains usable |

### Pass criteria
- No data loss offline; online sync never blocks POS.

---

## E2E-14 — Supplier return of bad stock

| | |
| --- | --- |
| **Priority** | P1 |
| **Apps** | Both |
| **Actors** | Admin / Inventory |
| **Goal** | Damaged/expired stock returned to vendor with document |

### Preconditions
- Quarantined or expired batch with qty > 0; supplier exists.

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Admin | Supplier returns → create return for Demo Pharma Dist. with that batch qty | Return note number |
| 2 | Admin | Medicine detail | Batch qty reduced by returned qty |
| 3 | Admin | Supplier balance / docs | Reflects return policy as implemented |

### Pass criteria
- Stock down; return listed; cannot return more than available.

---

## E2E-15 — Multi-role access control tour

| | |
| --- | --- |
| **Priority** | P0 |
| **Apps** | Both |
| **Actors** | All seven roles |
| **Goal** | Each role lands correctly and cannot cross portals |

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Admin | Login | Admin nav includes Settings, Purchases, Reports |
| 2 | Shop | Login | No Settings; has Billing |
| 3 | Pharmacist | Login | Shop shell; no Settings |
| 4 | Inventory | Login | POs, Stocktake, Scan invoice visible |
| 5 | Accountant | Login | Reports visible; no Settings |
| 6 | Supplier | Login | Supplier portal only; no POS |
| 7 | Delivery | Login | Delivery portal only; no stock edit |
| 8 | Each | Manually hit another portal URL if possible | Redirect or deny |

### Pass criteria
- Matrix in Testing Guide §2.3 holds for every role.

---

## E2E-16 — Backup / restore round-trip (desktop)

| | |
| --- | --- |
| **Priority** | P2 |
| **Apps** | Desktop |
| **Actors** | Admin |
| **Goal** | Shop can recover dual DB backup |

### Preconditions
- Known marker data (unique medicine name `BACKUP-MARKER-01`).
- Use disposable profile / copy — restore is destructive.

### Steps
| # | Actor | Action | Expected |
| --- | --- | --- | --- |
| 1 | Admin | Create marker medicine → Backup export | Zip/files saved |
| 2 | Admin | Delete/rename marker or use second machine profile | Marker gone or absent |
| 3 | Admin | Restore backup → app restarts | Marker medicine present again |

### Pass criteria
- Local + service data restored together as documented.

---

## E2E-17 — Mobile ↔ desktop business parity smoke

| | |
| --- | --- |
| **Priority** | P1 |
| **Apps** | Both (same logical shop data only if shared DB — else run parallel seeds) |
| **Actors** | Admin, Shop, Delivery |
| **Goal** | Critical journeys work on mobile UI |

### Steps
| # | Journey | Mobile expected |
| --- | --- | --- |
| 1 | Login portals | Correct `/(admin|shop|supplier|delivery)` |
| 2 | Scan invoice camera/gallery → confirm | Purchase posted |
| 3 | POS sale | Stock down |
| 4 | Delivery accept/deliver | Status synced in mobile lists |
| 5 | Settings OCR key | Masked after save |

### Pass criteria
- Same business rules as desktop; UI differences (share vs print) allowed.

---

## E2E-18 — End-of-day closed loop (master scenario)

| | |
| --- | --- |
| **Priority** | P0 |
| **Apps** | Desktop recommended |
| **Actors** | Admin, Inventory, Shop, Delivery, Supplier, Accountant |
| **Goal** | One continuous “shop day” story for demo/UAT sign-off |

### Steps (single narrative)
1. **Admin** opens shop: check Dashboard alerts.  
2. **Inventory** receives goods via **Scan invoice** (or PO receive).  
3. **Shop** sells 2 bills (one with customer for delivery).  
4. **Shop** places home delivery; **Delivery** accepts and delivers.  
5. **Admin** pays supplier partially; **Supplier** confirms Balance.  
6. **Shop** processes one return on bill #1.  
7. **Pharmacist** confirms expired batch still blocked.  
8. **Accountant** opens Reports for today — sales, valuation, payables.  
9. **Admin** verifies audit (OCR import / void if any) and Settings secrets still masked.

### Pass criteria
- All nine beats succeed without data corruption; balances and stock reconcile to tester’s notepad.

---

## Traceability matrix (feature → E2E)

| Feature area | Covered by |
| --- | --- |
| Setup / users / settings | E2E-01, E2E-15 |
| Medicines / batches | E2E-01, E2E-03 |
| Purchase / payables | E2E-01, E2E-07 |
| Scan invoice OCR | E2E-02, E2E-18 |
| PO / stocktake / supplier return | E2E-04, E2E-05, E2E-14 |
| POS / FEFO / park / void | E2E-01, E2E-03, E2E-10, E2E-11 |
| Returns | E2E-06 |
| Deliveries (shop + supplier) | E2E-08, E2E-09 |
| Chat / WhatsApp | E2E-07 |
| Reports | E2E-12, E2E-18 |
| Offline / cloud | E2E-13 |
| Backup | E2E-16 |
| Mobile parity | E2E-17 |
| Role gates | E2E-15 |

---

## Execution sheet (copy per build)

| ID | Priority | Result | Tester | Date | Notes |
| --- | --- | --- | --- | --- | --- |
| E2E-01 | P0 | | | | |
| E2E-02 | P0 | | | | |
| E2E-03 | P0 | | | | |
| E2E-04 | P1 | | | | |
| E2E-05 | P1 | | | | |
| E2E-06 | P0 | | | | |
| E2E-07 | P0 | | | | |
| E2E-08 | P0 | | | | |
| E2E-09 | P1 | | | | |
| E2E-10 | P1 | | | | |
| E2E-11 | P1 | | | | |
| E2E-12 | P1 | | | | |
| E2E-13 | P0 | | | | |
| E2E-14 | P1 | | | | |
| E2E-15 | P0 | | | | |
| E2E-16 | P2 | | | | |
| E2E-17 | P1 | | | | |
| E2E-18 | P0 | | | | |

**Release gate:** all **P0** = Pass; **P1** Pass or written waiver; no open P0 defects.
