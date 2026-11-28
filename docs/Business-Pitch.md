# Medical Store Manager — Business Pitch

**Product:** Medical Store Manager (branded in-app as MediCare Pharmacy)  
**Platforms:** Windows desktop + Android/iOS mobile (offline-first)  
**Version:** 1.0  
**Audience:** Pharmacy owners, multi-role shop teams, suppliers, delivery riders, investors / partners

---

## 1. Elevator pitch

Medical Store Manager is an **offline-first pharmacy OS** for one shop: stock by batch and expiry, counter billing, supplier payables, returns, home delivery, and role-based portals — on **desktop and mobile**, without needing the cloud to sell.

Optional cloud sync and **invoice photo OCR → purchase** are available when the shop is online.

---

## 2. Problem

| Pain | Today’s reality |
| --- | --- |
| Stock mistakes | Wrong batch sold, expired packs slip through, no FEFO discipline |
| Paper GRNs | Dealer invoices typed by hand; slow and error-prone |
| Role chaos | Same login for owner, cashier, rider, and supplier — or Excel + WhatsApp |
| Internet dependence | Many pharmacy tools stop when the line drops |
| Fragmented tools | POS + inventory + delivery + supplier chat live in different apps |

---

## 3. Solution

One product, four portals, seven roles:

| Portal | Who | What |
| --- | --- | --- |
| **Admin Console** | Owner / manager | Full control: catalog, purchases, money, users, backup, OCR, cloud |
| **Shop workspace** | Cashier, pharmacist, inventory, accountant | Sell, stock ops, reports (by role) |
| **Supplier portal** | Linked vendors | Own invoices, balance, B2B deliveries, chat |
| **Delivery portal** | Riders | Accept jobs, mark delivered / failed |

Data stays on the device (dual SQLite). Cloud is optional backup / messaging when configured.

---

## 4. Feature map (pitch-ready)

### 4.1 Counter & sales
- POS billing with tax, discount, customer attach
- **FEFO** batch pick; **block** expired / quarantined / recalled stock
- Park cart, void sale, split payment (where enabled)
- Printable / shareable invoices
- Sale returns → credit notes (optional quarantine restock)

### 4.2 Inventory & purchasing
- Medicine master + batches (qty, MRP, purchase price, expiry, status)
- Suppliers, balances, supplier payments
- Direct **Purchase (GRN)** and **Purchase orders → receive**
- **Scan invoice:** photo/file → OCR draft → edit → confirm Purchase (stock + payable)
- Supplier returns, stocktake with ledger variances
- Low-stock & near-expiry alerts; reorder hints in reports

### 4.3 Customers & delivery
- Retail customer master + history
- Shop home deliveries (assign rider)
- Supplier → clinic/store B2B deliveries
- Delivery status machine: pending → accepted → out → delivered / failed / cancelled
- Proof of delivery / failure reason (where supported)

### 4.4 Collaboration
- In-app chat across shop / supplier / delivery
- Optional **WhatsApp** deep-link using shop / supplier phones from Settings

### 4.5 Finance & control
- Reports: sales trend, top medicines, stock valuation, purchases, profit, payables aging, slow-moving, reorder suggestions
- Audit log for sensitive actions (including `invoice.scan.import`)
- Dual-DB **backup / restore** (Admin)
- Encrypted OCR API key at rest; masked in Settings UI

### 4.6 Platforms & ops
- **Desktop (Electron + SQLite)** for the counter PC
- **Mobile (Expo)** for floor / inventory / delivery on the go
- Offline always; online sync outbox when Admin enables cloud API
- Connectivity banner (offline / online / syncing)

---

## 5. Roles (who uses what)

| Role | Login focus | Pitch line |
| --- | --- | --- |
| **Administrator** | Full shop | “One owner login to run money, users, and stock.” |
| **Medical Shop** | POS & customers | “Cashier sells without touching settings or payables.” |
| **Pharmacist** | Safe dispensing | “Expired/quarantined packs cannot be sold.” |
| **Inventory Manager** | PO, GRN, stocktake, Scan invoice | “Receiving and counts without Admin every time.” |
| **Accountant** | Reports | “Margins and aging without owning the counter.” |
| **Supplier** | Own portal | “Vendor sees *their* bills and balance only.” |
| **Delivery** | Jobs only | “Rider closes the loop without stock access.” |

Default demo accounts (change after install):

| Username | Password | Role |
| --- | --- | --- |
| `admin` | `admin123` | Administrator |
| `shop` | `shop123` | Medical Shop |
| `delivery` | `delivery123` | Delivery |

Other roles are created by Admin under Settings → Users.

---

## 6. Competitive angles

1. **Offline-first** — billing and stock never wait on Wi‑Fi  
2. **Batch-true pharmacy model** — expiry and quarantine are first-class  
3. **Four portals, one codebase story** — shop + supplier + rider, not three vendors  
4. **OCR GRN** — photograph dealer invoice → confirm purchase  
5. **Desktop + mobile parity** — same business rules on PC and phone  

---

## 7. Demo story (5–7 minutes)

1. **Admin** dashboard → low stock / expiry snapshot  
2. Add medicine + batch (or receive via **Scan invoice** / Purchase)  
3. Switch to **shop** → POS bill with FEFO → print/share invoice  
4. Place **delivery** → **delivery** login → Accept → Delivered  
5. **Supplier** login → show own purchases & balance  
6. **Accountant** / Admin → Reports (sales / valuation)  
7. Settings → backup mention + optional OCR key (encrypted)

---

## 8. Pricing / packaging (suggested talking points)

| Tier | Includes | Notes |
| --- | --- | --- |
| **Shop Core** | Desktop offline POS + stock + returns + alerts | Per PC / shop |
| **Team** | + 7 roles, supplier & delivery portals, mobile | Per shop license |
| **Smart inbound** | + Invoice OCR (customer’s vision API key) | Usage billed by OCR provider |
| **Cloud Assist** | + Sync outbox / audit backup when API online | Optional SaaS add-on |

*(Final commercial terms are set by the seller; this section is a pitch scaffold.)*

---

## 9. Implementation & trust

- Local dual SQLite (shop data + service/delivery/chat)  
- Role gates on every sensitive action  
- OCR secrets encrypted (AES-256-GCM); UI shows mask only  
- Audit events for import / voids / stock posts  
- Mobile parity tracked in `medical-store-mobile/docs/Parity-Checklist.md`

---

## 10. Ask / next step

| Stakeholder | Ask |
| --- | --- |
| Pharmacy owner | Pilot on one counter PC + one Android device for 14 days |
| Investor / partner | Review demo + this pitch + tester pack |
| IT / implementer | Follow **Testing Guide** seed data, then go-live checklist |

**Related docs**
- `docs/Application-Guide.md` — full product guide  
- `docs/Testing-Guide.md` — tester roles, steps, data priority  
- Mobile: `medical-store-mobile/docs/Application-Guide.md`
