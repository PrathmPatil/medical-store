# Medical Store Manager — Application Guide

**Product:** Medical Store Manager (shown on the login screen as MediCare Pharmacy)  
**Type:** Windows desktop application for a medical shop  
**Version:** 1.0.0  
**Works:** Offline on one computer. No internet is required for billing, stock, or reports. WhatsApp chat opens the user’s WhatsApp app when a message is sent that way.

This guide describes every screen, what each role can do, and how the main workflows fit together.

**Also see:** [Business Pitch](./Business-Pitch.md) · [Testing Guide](./Testing-Guide.md) · [E2E Test Cases](./E2E-Test-Cases.md)

---

## 1. What the application is for

Medical Store Manager runs a pharmacy from one Windows PC. It covers:

- Medicine and batch stock (quantity, MRP, expiry)
- Buying stock from suppliers and tracking money owed to them
- Counter billing (POS) with tax, discount, and printed invoices
- Customers and sale returns (credit notes)
- Low-stock and near-expiry alerts
- Sales, stock, purchase, and profit reports
- Home deliveries assigned to a delivery person
- Chat between the shop, suppliers, and delivery staff, with an option to also send the message on WhatsApp
- A separate desktop for suppliers and a separate desktop for delivery staff

Each person signs in with their own username. The app opens only the dashboard that matches their role.

---

## 2. How data is stored

All data stays on the computer that runs the app. There is no cloud account.

Two database files are kept in the Windows user data folder for this app:

| File | What it holds |
| --- | --- |
| Local database | Shop profile, medicines, batches, suppliers, purchases, payments, customers, sales, returns, users |
| Service database | Deliveries, supplier delivery customers, chat threads and messages |

Admin can export both files together from **Settings → Backup**, and restore them later. Restore replaces the current data and restarts the app.

Each installed copy has its own data. Installing the app on another PC does not share stock or bills with this PC.

---

## 3. Sign-in

**Screen:** Login  
**Who:** Everyone, before any other page

The user enters a username and password. After a successful login the app opens that person’s home dashboard. A person who is already signed in is sent straight to their dashboard.

Built-in accounts (created the first time the app starts):

| Role | Username | Password | Home screen |
| --- | --- | --- | --- |
| Administrator | `admin` | `admin123` | Admin dashboard (`/`) |
| Medical Shop / Cashier | `shop` | `shop123` | Shop workspace (`/shop`) |
| Delivery | `delivery` | `delivery123` | Delivery portal (`/delivery`) |
| Pharmacist | Created by Admin | Chosen at creation | Shop workspace (`/shop`) |
| Inventory Manager | Created by Admin | Chosen at creation | Shop workspace (`/shop`) |
| Accountant | Created by Admin | Chosen at creation | Shop workspace (`/shop`) |
| Supplier | Created by Admin, linked to a supplier | Chosen at creation | Supplier portal (`/supplier`) |

Change these passwords after first use. Admin does that under **Settings → Users** or **Change my password**.

A supplier login does not exist until Admin creates it and links it to a supplier record. The supplier record should have a phone number if WhatsApp chat is needed.

---

## 4. Roles overview

Seven roles. A user has one role. Admin can disable a user so they can no longer sign in.

| Role | Portal | Typical person | Main job |
| --- | --- | --- | --- |
| Administrator | Admin Console | Owner / manager | Full shop control, users, money, cloud |
| Medical Shop | Shop workspace | Cashier / counter staff | Sell, customers, returns, deliveries |
| Pharmacist | Shop workspace | Dispensing pharmacist | Counter sales with clinical stock awareness |
| Inventory Manager | Shop workspace | Store / warehouse lead | Stock, POs, stocktake, supplier returns |
| Accountant | Shop workspace | Accounts staff | Reports, margins, payables visibility via reports |
| Supplier | Supplier Portal | External vendor | Own purchases, balance, B2B deliveries, chat |
| Delivery | Delivery Portal | Rider | Accept and complete delivery jobs |

Detailed sections and use cases for each role follow in **section 5**.

---

## 5. Sections by role (with use cases)

### 5.1 Shared: Login

**Section:** Login screen  
**Use case:** Any staff member opens the app, enters username and password, and is routed only to the dashboard that matches their role. Disabled users cannot sign in.

---

### 5.2 Administrator (`admin`)

**Responsibility:** Run the whole shop — operations, money, users, backup, and optional cloud sync.  
**Home:** Admin Console (`/`).

| Section | Description / use case |
| --- | --- |
| **Dashboard** | Start-of-day overview: today’s sales and bill count, month sales, low stock, near-expiry, stock value, and a short sales chart. Use case: owner checks health of the shop before opening the counter. |
| **POS Billing** | Full counter billing: FEFO batch pick, discounts, tax, split/park/void flows as available. Use case: fill in when a cashier is busy, or process a special bill yourself. |
| **Medicines** | Catalog search, add/edit SKUs, CSV import, open detail for batches. Use case: keep the master medicine list accurate (name, HSN, reorder level). |
| **Medicine detail** | Manage batches (qty, MRP, expiry, quarantine/recall status). Use case: investigate a short-dated or quarantined batch and adjust status. |
| **Suppliers** | Supplier directory, outstanding balances, record payments, open chat. Use case: onboard a new vendor and record a payment against their balance. |
| **Purchases** | Purchase invoice list and **New purchase** goods receipt. Use case: book stock received at the counter without a formal PO. |
| **Scan invoice** | Photo/file OCR draft → review/edit → confirm as Purchase (stock + supplier balance). Use case: photograph a dealer invoice and post GRN after checking lines. Offline: attach image and enter lines manually if OCR API key is empty. |
| **Purchase orders** | Create PO → receive into stock. Use case: plan an order, then receive when the van arrives. |
| **Supplier returns** | Return damaged/expired stock to a supplier. Use case: clear quarantined goods back to vendor with a return note. |
| **Stocktake** | Count sheets, variance, post adjustments. Use case: month-end physical count and correct book stock. |
| **Sales / Invoice** | History and printable invoice. Use case: reprint a bill for a customer or audit a past sale. |
| **Customers** | Retail customer master and their purchase history. Use case: find a regular customer before billing or delivery. |
| **Returns** | Sale returns / credit notes (with quarantine policy). Use case: accept a customer return and restore or quarantine stock. |
| **Chat** | In-app DM + optional WhatsApp. Use case: coordinate with supplier or rider without leaving the desk. |
| **Deliveries** | Place/assign/cancel shop home deliveries. Use case: send a bill to a patient’s home and assign the rider. |
| **Alerts** | Low stock and expiry lists. Use case: decide what to reorder or move before it expires. |
| **Reports** | Revenue, cost, margin, trends, valuation, payables aging, slow-moving, reorder ideas. Use case: weekly P&L and stock health review. |
| **Settings** | Shop profile, users (all roles), passwords, dual-DB backup/restore, audit log, **Cloud sync**, **OCR API** (`ocr_api_base_url`, `ocr_api_key`, `ocr_model`). Use case: create staff logins, enable online backup of tasks/logs when the API is up, configure vision OCR for Scan invoice. |

**Cannot do while signed in as Admin:** open the Supplier Portal or Delivery Portal UIs (those are separate logins). Manage shop deliveries from **Deliveries** instead.

---

### 5.3 Medical Shop / Cashier (`shop`)

**Responsibility:** Day-to-day counter work — sell, serve customers, returns, alerts, deliveries.  
**Home:** Shop workspace (`/shop`).

| Section | Description / use case |
| --- | --- |
| **Dashboard** | Today’s and month sales, low stock, expiry counts. Use case: cashier sees what needs attention before the rush. |
| **POS Billing** | Primary selling screen: search medicine, pick batch with stock, cart, customer, pay, print. Use case: “Customer wants 2 strips of X and pays cash.” |
| **Medicines** | Look up products and batch stock (add/edit limited by shop process). Use case: check if a brand is in stock and when it expires. |
| **Sales / Invoice** | List and reprint bills. Use case: customer asks for a copy of this morning’s invoice. |
| **Customers** | Add/find retail customers. Use case: save phone/address for a delivery or loyalty follow-up. |
| **Returns** | Process a return against an invoice. Use case: customer brings unused medicine back with the bill. |
| **Chat** | Message suppliers/partners locally (queues to cloud when online). Use case: ask supplier if a short item is coming today. |
| **Deliveries** | Place home delivery for a billed customer. Use case: patient cannot wait; send the parcel with the rider. |
| **Alerts** | Low stock / near expiry. Use case: warn the inventory person or Admin what is finishing. |

**Cannot do:** Settings, user management, supplier directory payments, full purchase booking (Admin), or deep financial reports (Accountant/Admin). No Supplier/Delivery portals.

---

### 5.4 Pharmacist (`pharmacist`)

**Responsibility:** Dispensing-focused counter role — same shop shell as cashier, with emphasis on correct medicine/batch selection and patient-facing sales.  
**Home:** Shop workspace (`/shop`).

| Section | Description / use case |
| --- | --- |
| **Dashboard** | Same operational snapshot as shop staff. Use case: see expiry pressure before dispensing. |
| **POS Billing** | Dispense and bill with FEFO/quarantine hard blocks. Use case: ensure expired or quarantined packs cannot be sold. |
| **Medicines / detail** | Verify strength, manufacturer, batch, and expiry before sale. Use case: double-check the correct SKU for a prescription. |
| **Sales / Invoice** | Review what was dispensed. Use case: counselling follow-up on a previous bill. |
| **Customers** | Maintain patient/customer contact details. Use case: link a bill to the right person for returns later. |
| **Returns** | Handle returns carefully (quarantine policy). Use case: take back a pack and keep it out of sellable stock if policy says so. |
| **Chat** | Coordinate with shop/inventory/supplier. Use case: confirm substitute availability. |
| **Deliveries** | Arrange home supply when needed. Use case: chronic patient gets monthly medicines delivered. |
| **Alerts** | Act on near-expiry and low stock. Use case: prefer near-expiry packs that are still valid (FEFO). |

**Cannot do:** Settings, Admin-only supplier payments, or Accountant-only report set unless also given that role (one role per user).

---

### 5.5 Inventory Manager (`inventory`)

**Responsibility:** Stock accuracy and inbound/outbound goods — POs, stocktake, catalog, returns to supplier.  
**Home:** Shop workspace (`/shop`). Extra nav: purchase orders, stocktake (and related stock flows).

| Section | Description / use case |
| --- | --- |
| **Dashboard** | Stock pressure signals (low / expiry). Use case: plan the day’s receiving and put-away. |
| **Medicines / detail** | Maintain catalog and batch statuses (OK / quarantined / recalled). Use case: quarantine a suspect batch after a complaint. |
| **Purchase orders** | Create and receive POs. Use case: raise a PO for reorder-list items, then receive when goods arrive. |
| **Scan invoice** | Same OCR → review → Purchase flow as Admin. Use case: receive a dealer bill on the floor and post stock after checking OCR lines. |
| **Stocktake** | Physical count and post variances to ledger. Use case: wall-to-wall count for one shelf or full store. |
| **Supplier returns** *(when available on route)* | Send stock back to vendor. Use case: return expired goods from quarantine. |
| **POS / Sales / Customers / Returns** | Available in shop shell for operational coverage. Use case: help at counter during peak, or adjust after a wrong sale. |
| **Deliveries** | Support shop dispatch. Use case: pack a delivery order from correct batches. |
| **Alerts** | Drive reorder and expiry actions. Use case: build tomorrow’s PO from low-stock alerts. |
| **Chat** | Talk to suppliers about shortages and ETA. Use case: “When will batch B arrive?” |

**Cannot do:** Settings/users, or Accountant-only deep finance screens. No Supplier/Delivery portals.

---

### 5.6 Accountant (`accountant`)

**Responsibility:** Financial visibility — sales/purchase margins, valuation, aging, and export-minded reporting.  
**Home:** Shop workspace (`/shop`) with **Reports** enabled.

| Section | Description / use case |
| --- | --- |
| **Dashboard** | High-level sales and stock signals. Use case: morning check before diving into reports. |
| **Reports** | Date-range P&L style views: revenue, cost, gross profit, trends, stock valuation, purchase summary, payables aging, slow-moving, reorder suggestions, CSV exports where available. Use case: prepare weekly management numbers or GST-ready sales extract. |
| **Sales / Invoice** | Trace a figure back to an invoice. Use case: explain a spike in yesterday’s revenue. |
| **Customers / Returns** | Understand credit notes vs sales. Use case: reconcile returns against billed revenue. |
| **POS / Medicines / Deliveries / Chat / Alerts** | Read/operate within shop shell as needed. Use case: verify a bill or stock value question without Admin login. |

**Cannot do:** Settings, user admin, or inventoring PO/stocktake rights (those are Inventory/Admin). No Supplier/Delivery portals.

---

### 5.7 Supplier (`supplier`)

**Responsibility:** External vendor working only with *this* shop — own invoices, balance, B2B customers, deliveries, chat.  
**Home:** Supplier Portal (`/supplier`). Must be linked to one supplier record.

| Section | Description / use case |
| --- | --- |
| **Home** | Outstanding balance, purchase totals, unread chat. Use case: see what the shop still owes before calling. |
| **Purchases** | Invoices the shop booked against this supplier only. Use case: confirm a delivery was recorded. |
| **Balance** | View payments Admin recorded (date, amount, method, notes). Use case: match your bank credit to shop payments. *Cannot post payments here.* |
| **Customers** | Your delivery destinations: loose person or medical store. Use case: keep addresses for store-to-store drops. |
| **Deliveries** | Place **Supplier → store** jobs and assign a rider; cancel if not finished. Use case: send goods to a local clinic and track the rider. |
| **Chat** | Message shop staff; **Send on WhatsApp** uses the shop WhatsApp number from Settings. Use case: confirm PO quantities or payment reminders. |

**Cannot do:** See other suppliers’ data, edit shop stock, run POS, change Settings, or manage users.

---

### 5.8 Delivery person (`delivery`)

**Responsibility:** Field execution — accept jobs and mark them delivered (with POD/failure where supported).  
**Home:** Delivery Portal (`/delivery`).

| Section | Description / use case |
| --- | --- |
| **Dashboard** | Counts: pending, out, delivered today. Use case: plan the next pickup before leaving. |
| **My deliveries** | Job list (shop retail or supplier kind): customer, phone, address, status, rider. **Accept** → on the way; **Mark delivered** (or failed) with proof/reason. Use case: pick an unassigned pending job, drop the parcel, close the job. |
| **Chat** | Coordinate with shop or supplier. Use case: “Customer not home — what next?” |

**Delivery statuses**

| Status | Meaning |
| --- | --- |
| Pending | Created, not yet accepted |
| Accepted | Rider took the job |
| Out | On the way |
| Delivered | Finished successfully |
| Failed | Could not complete (reason) |
| Cancelled | Stopped by shop or supplier |

**Cannot do:** Create/cancel deliveries for the shop, open POS, change stock, reports, or settings.

---

### 5.9 Access matrix (quick)

| Section | Admin | Shop | Pharmacist | Inventory | Accountant | Supplier | Delivery |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Dashboard (own portal) | Yes | Yes | Yes | Yes | Yes | Yes | Yes |
| POS Billing | Yes | Yes | Yes | Yes | Yes | — | — |
| Medicines | Yes | Yes | Yes | Yes | Yes | — | — |
| Suppliers / Purchases | Yes | — | — | PO/stock focus | — | Own view | — |
| Purchase orders / Stocktake | Yes | — | — | Yes | — | — | — |
| Reports | Yes | — | — | — | Yes | — | — |
| Settings / Users / Cloud | Yes | — | — | — | — | — | — |
| Shop deliveries (create) | Yes | Yes | Yes | Yes | Yes | Own B2B | — |
| Delivery jobs (accept) | — | — | — | — | — | — | Yes |
| Chat | Yes | Yes | Yes | Yes | Yes | Yes | Yes |

---


## 6. Main workflows

### 6.1 Sell at the counter

1. Admin, Medical Shop, Pharmacist, Inventory, or Accountant opens **POS Billing**.
2. Search a medicine and add a batch that still has quantity (expired/quarantined blocked).
3. Set quantity. Optional line discount and bill discount.
4. Attach a customer or add one on the spot.
5. Check tax, amount due, and amount paid.
6. Complete the sale. Stock goes down. The invoice opens for printing.

### 6.2 Bring stock in from a supplier

1. Admin adds the supplier under **Suppliers** (include phone if chat/WhatsApp is needed).
2. Admin opens **Purchases → New purchase**, picks that supplier, and enters batches. Or Admin/Inventory opens **Scan invoice**, picks a photo, reviews OCR lines (dealer/medicine/batch/qty/price), and confirms — audit `invoice.scan.import`.
3. Stock increases. The supplier’s outstanding balance increases by the unpaid amount.
4. When the shop pays, Admin records it on the supplier row. Balance goes down. The supplier sees the payment under **Balance**.

### 6.3 Return a sale

1. Medical Shop or Admin opens **Returns**.
2. Select the invoice.
3. Enter return quantity per line and a reason.
4. Save. A credit note is created and the batch quantity is restored.

### 6.4 Home delivery from the shop

1. Shop or Admin opens **Deliveries → Place delivery**.
2. Pick a shop customer or type name, phone, and address. Optionally assign the delivery user.
3. Delivery person signs in, opens **My deliveries**, and clicks **Accept**, then **Mark delivered**.

### 6.5 Supplier delivery

1. Admin creates a supplier user in **Settings** and links the supplier.
2. Supplier signs in, adds customers, then **Place delivery**.
3. The same delivery person accepts and completes the job. Shop deliveries and supplier deliveries appear in one rider list, with the kind labeled.

### 6.6 Chat and WhatsApp

1. From **Suppliers**, Admin clicks **Open chat**, or anyone opens **Chat** and picks a person.
2. **Send** stores the message on this computer.
3. **Send on WhatsApp** stores the message and opens `wa.me` with the text. The other person must have WhatsApp. The app does not receive WhatsApp replies back into the inbox. Replies typed in WhatsApp stay in WhatsApp. Replies typed in this app stay in this app.

Supplier WhatsApp messages go to the shop number in **Settings → Shop WhatsApp**. Shop messages to a supplier use that supplier’s phone.

---

## 7. Business rules the app enforces

- Login requires username and password.
- New user password must be at least 4 characters.
- A supplier user must be linked to a supplier.
- Medicine name is required. Reorder level cannot be negative.
- A batch needs a batch number, expiry date, MRP greater than 0, and a non-negative quantity.
- A purchase needs a supplier and at least one valid line.
- A sale needs at least one cart line. Discount cannot be negative and is capped at the cart subtotal. Tax is applied after discount.
- A return needs an invoice, and return quantity cannot exceed the quantity sold.
- A supplier payment needs a supplier, an amount greater than 0, and a date.
- Chat messages cannot be empty and cannot be longer than 2000 characters.
- Money is shown in Indian rupees with two decimal places.

---

## 8. Printing and money

- Invoices are viewed on the **Invoice** page and printed with the normal Windows print dialog. Choosing **Microsoft Print to PDF** saves a PDF. The app does not include a separate print-preview window.
- Amounts always show two decimals (for example ₹0.00).

---

## 9. Sharing the app with another computer

People who use the app do not need Node.js or the source code.

From the `share` folder:

| File | How to use it |
| --- | --- |
| `MedicalStoreManager-Setup-1.0.0.exe` | Run the installer, then open **Medical Store Manager** from the desktop shortcut |
| `Medical Store Manager-1.0.0-win.zip` | Unzip the whole folder and run `Medical Store Manager.exe` inside it. Do not move the exe out of that folder |

The app is not code-signed. Windows may show SmartScreen. Choose **More info → Run anyway**, or right-click the file → **Properties** → **Unblock**.

---

## 10. Blueprint features added for retail core

Aligned with the SaaS Architecture Blueprint where they fit a single-PC desktop:

- **FEFO + expired / quarantined hard block** at POS (expired and quarantined batches cannot be sold)
- **Stock ledger** on sales, returns, purchases, and manual adjustments
- **Batch status:** OK / Quarantined / Recalled (Adjust on medicine detail)
- **Medicine CSV import** (Admin → Medicines)
- **Delivery statuses:** pending → accepted → out → delivered / failed, with proof-of-delivery and failure reason
- **Reports:** expiry exposure and SKU gross margin
- **Audit log** in Settings

Full SaaS product pieces (live multi-tenant cloud, multi-branch stock, MFA, prescriptions) remain deferred — see `docs/Blueprint-Gap-Analysis.md` and `docs/Blueprint-Remaining-SaaS.md`.

A **SaaS scaffold** is available under `saas/` plus **Settings → Cloud sync** (admin): local outbox, feature-flag rows, and optional push/pull to a local API. That is preparation only; processors still return `review_required`.

## 11. What this version does not do

- It does not sync live between two PCs by default. Each PC has its own database unless someone restores a backup, or an admin enables the experimental Cloud sync bridge against a running SaaS API.
- It does not pull incoming WhatsApp messages into the chat inbox (no WhatsApp Business API; adapter stub only in `saas/`).
- It does not support online multi-branch stock yet.
- It does not include a separate mobile app. Supplier and delivery people use the same Windows program with their own login.

---

## 12. Page index

| Page | Path after login | Roles |
| --- | --- | --- |
| Login | `/login` | Signed-out users |
| Dashboard | `/` or `/shop` | Admin; Shop / Pharmacist / Inventory / Accountant |
| POS Billing | `/billing` or `/shop/billing` | Admin; Shop / Pharmacist / Inventory / Accountant |
| Medicines | `/medicines` or `/shop/medicines` | Admin; Shop / Pharmacist / Inventory / Accountant |
| Medicine detail | `/medicines/:id` | Same as Medicines |
| Suppliers | `/suppliers` | Admin |
| Purchases | `/purchases` | Admin |
| New purchase | `/purchases/new` | Admin |
| Scan invoice | `/purchases/scan` or `/shop/purchases/scan` | Admin; Inventory |
| Purchase orders | `/purchase-orders` or `/shop/purchase-orders` | Admin; Inventory |
| Supplier returns | `/supplier-returns` | Admin (Inventory where routed) |
| Stocktake | `/stocktake` or `/shop/stocktake` | Admin; Inventory |
| Sales | `/sales` or `/shop/sales` | Admin; Shop / Pharmacist / Inventory / Accountant |
| Invoice | `/sales/:id` | Same as Sales |
| Customers | `/customers` or `/shop/customers` | Admin; Shop / Pharmacist / Inventory / Accountant |
| Returns | `/returns` or `/shop/returns` | Admin; Shop / Pharmacist / Inventory / Accountant |
| Alerts | `/alerts` or `/shop/alerts` | Admin; Shop / Pharmacist / Inventory / Accountant |
| Chat | `/chat`, `/shop/chat`, `/supplier/chat`, `/delivery/chat` | All signed-in roles |
| Deliveries | `/deliveries`, `/shop/deliveries`, `/supplier/deliveries` | Admin; shop-like roles; Supplier (own) |
| Reports | `/reports` or `/shop/reports` | Admin; Accountant |
| Settings | `/settings` | Admin |
| Supplier home | `/supplier` | Supplier |
| Supplier purchases | `/supplier/purchases` | Supplier |
| Supplier balance | `/supplier/balance` | Supplier |
| Supplier customers | `/supplier/customers` | Supplier |
| Delivery dashboard | `/delivery` | Delivery |
| My deliveries | `/delivery/jobs` | Delivery |

Full section/use-case detail: **section 5**.
