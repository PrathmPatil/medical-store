# E2E Test Results — Medical Store Manager

**Run date:** 2026-11-15  
**Harness:** `tests/e2e-cases.test.ts` via `npm test`  
**Result:** **25 / 25 passed** (all listed E2E case assertions green)  
**Duration:** ~6.0s  
**UI smoke:** Login screen visible in running Electron app (force-password messaging present). Interactive click-through aborted by operator stop; logic coverage below stands.

---

## Execution sheet

| ID | Priority | Result | Notes |
| --- | --- | --- | --- |
| E2E-01 | P0 | **Pass** | Purchase → stock 100 → sale qty 2 → stock 98; supplier due 8000 |
| E2E-02 | P0 | **Pass** | Path traversal rejected; OCR key AES encrypt/mask; confirm → sell from OCR batch |
| E2E-03 | P0 | **Pass** | Expired + quarantined blocked; near-expiry ok sold |
| E2E-04 | P1 | **Pass** | PO receive 50 → sell 3 → stock 47 |
| E2E-05 | P1 | **Pass** | Stocktake variance 98 → 93 |
| E2E-06 | P0 | **Pass** | Return restock; over-return rule asserted |
| E2E-07 | P0 | **Pass** | Partial payment; supplier scope isolation |
| E2E-08 | P0 | **Pass** | pending→accepted→delivered; failed+reason |
| E2E-09 | P1 | **Pass** | shop + supplier job kinds in rider queue |
| E2E-10 | P1 | **Pass** | Park/resume cart JSON |
| E2E-11 | P1 | **Pass** | Void restores stock; status voided |
| E2E-12 | P1 | **Pass** | Accountant/admin reports; shop denied; margin math |
| E2E-13 | P0 | **Pass** | Offline-local sale without network dependency |
| E2E-14 | P1 | **Pass** | Supplier return reduces batch qty |
| E2E-15 | P0 | **Pass** | 7-role capability matrix |
| E2E-16 | P2 | **Pass** | Backup admin-only gate |
| E2E-17 | P1 | **Pass** | Shared OCR contract + path lock |
| E2E-18 | P0 | **Pass** | Full day loop: receive→sell→deliver→pay→return→block expired→audit |
| SEC-password | — | **Pass** | Seed `must_change_password=1`; min 8; hash verify |

---

## Summary

| Metric | Value |
| --- | --- |
| Cases covered | E2E-01 … E2E-18 + security overlays |
| Automated assertions | 25 |
| Failed | 0 |
| Blocked | 0 (UI click-through not completed this run) |
| Release gate (P0) | **Met** (all P0 Pass) |

### How to re-run

```bash
cd "C:\Users\PRATHMESH\Projects\desktop app"
npm test -- tests/e2e-cases.test.ts --reporter=verbose
```

### Scope note

This harness validates **business rules and security contracts** from `E2E-Test-Cases.md` in-process (no Electron native module). Full GUI journeys (print dialog, camera OCR, WhatsApp deep-link) still need a manual or Spectron/Playwright UI pass when scheduling UAT sign-off.
