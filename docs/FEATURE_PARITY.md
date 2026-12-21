# LECOVA feature parity (web, mobile, API)

Status as of 2026-12-21 on branch `lecova-stage-dev`. "Tested" means tested automatically here with synthetic data, not by real users or on real devices.

Mobile column: **API mode** = `EXPO_PUBLIC_DATA_BACKEND=api`. In the default Firestore mode the mobile app keeps its original features (transactions, mileage, statement, settings) and does not share data with the web app.

| Feature | API (server rules) | Web | Mobile (API mode) | How verified |
|---|---|---|---|---|
| Firebase sign-in, verified email, invite-only gate | Yes | Yes | Yes | API tests; web E2E; mobile typecheck and web-bundle smoke test only |
| Business onboarding, roles (owner/editor/viewer) | Yes | Yes (owner creates; roles enforced by API) | Create business | API tests |
| Per-business data isolation | Yes | – | – | API tests (cross-user access gets 404) |
| Income and expenses, categories, VAT split, business-use % | Yes | Yes | Add/list (basic fields) | API tests; web E2E |
| Duplicate warning with "save anyway" | Yes | Yes | Yes | API tests; web E2E |
| Retry-safe saves (client reference) | Yes | Yes | Yes | API tests |
| Invoices: create, number, duplicate, mark sent, payments, PDF | Yes | Yes (full editor, PDF download) | Create (one line), duplicate, mark sent, mark paid; no PDF on the phone | API tests; web E2E |
| Contacts | Yes | Yes | – (web only) | API tests; web E2E |
| Recurring items (generate when due) | Yes | Yes (settings) | – (web only) | API tests |
| Receipt OCR with review before saving | Yes (self-hosted Tesseract) | Upload or webcam | Camera, photo library or file | API tests (synthetic receipt); web E2E |
| Bank statement import (CSV, Excel, text PDF, scanned PDF/image), review, duplicates | Yes | Yes | Yes | API tests (CSV, XLSX, PDF); web E2E (CSV). Scanned statement accuracy depends on image quality |
| Vehicles (8 types) with HMRC rules | Yes | Yes | Yes | API tests (bands, rate change in 2026-27, bicycles) |
| Journeys linked to vehicles; mileage summary | Yes | Yes | Yes | API tests; web E2E |
| Delivery platform statements; match payout to bank deposit (no double counting) | Yes | Yes | Yes | API tests; web E2E |
| Profit and loss, cash flow | Yes | Yes | Yes (view) | API tests; web E2E |
| CSV / Excel exports | Yes | Yes | – (web only, so files are not left on phones) | API tests |
| Tax summary (estimates: income tax, Class 4 NI, corporation tax, VAT threshold) | Yes | Yes | P&L only; tax summary on web | API tests |
| Assistant (answers from the user's own confirmed records) | Yes (rule-based, no paid AI) | Yes | Yes | API tests; web E2E |
| Documents library (receipts, statements) | Yes (encrypted at rest) | Yes | Upload via scan/import | API tests |
| Audit log of changes | Yes | – | – | API tests |
| Beta invite admin | Yes | Yes (settings, admins only) | – | API tests; web E2E |
| HMRC filing / MTD submission | **No** | No | No | Not built. The product must not claim it |
| VAT returns, payroll | Existing demo pages kept as they were | Existing pages | – | Unchanged; not connected to the new backend |

## Known gaps

- Mobile has not been run on a real phone or in Expo Go (that needs your device).
- The S3 storage driver has not been tested against a real bucket.
- OCR quality has only been checked on synthetic, clean images. Real receipts will sometimes need correcting at the review step.
- Firestore beta data has not been migrated (see `MIGRATION_RUNBOOK.md`).
