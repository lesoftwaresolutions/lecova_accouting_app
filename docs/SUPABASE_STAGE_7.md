# LECOVA Supabase — Stage 7 report: the web app on Supabase

Everything here ran locally against the local Supabase stack, with dummy data only. Nothing was deployed. The hosted LECOVA project was not touched, and LHR was never accessed.

## What changed

### 1. The web app can run on Supabase, with the same screens and behaviour
- One build setting picks the backend: `VITE_DATA_BACKEND=supabase`, with `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
- Without it, the app uses Firebase and the Express API exactly as before. Both backends stay switchable until stage 11.
- A new shared package, `lib/supabase-api`, answers every path the web pages call (`/transactions`, `/invoices/:id/payments`, `/imports/:id/rows`, …). It returns the same responses and errors as the API server, so no page needed changing.
- The package uses the database's rules and Row Level Security, the stage 4–6 RPCs, Storage uploads through `documents-intake`, the on-device reader, and the `reports` and `exports` functions.
- It reuses the API server's own response-shaping code (`lib/dto.ts`) and its validation schemas.

### 2. Sign-in with Supabase Auth (`src/lib/auth-backends.ts`, `src/lib/auth.tsx`, `src/pages/auth-gate.tsx`)
- The screens and wording are the same as before. Supabase now handles:
  - sign in;
  - "I have an invite" sign-up, still blocked by the stage 5 invite-only hook, which gives the same "not invited yet" message;
  - email confirmation, with a resend link;
  - forgotten password;
  - sign out.
- One new screen, **Choose a new password**: Supabase reset links return to the app, unlike Firebase's hosted page.
- Firebase sign-in is unchanged and is still the default.
- The web app only ever holds the public anon key. The build was checked: neither build contains the service-role key or any service-role text.

### 3. Downloads: CSV/Excel exports and invoice PDFs (new `exports` Edge Function)
- Covers `/exports/<dataset>`, `/imports/:id/export` and `/invoices/:id/pdf`. Data is read as the signed-in user, so Row Level Security applies.
- File names are the same as before, and every download is logged as `export.download`, as the API server does.
- To guarantee identical files, the sheet layouts and invoice drawing moved into shared files that the API server now uses too:
  - `services/export-sheets.ts`;
  - `services/invoice-pdf.ts`;
  - `lib/tabular.ts` `xlsxBytes`.

  The API server's output is unchanged: all 63 of its tests pass.
- The function uses PDFKit 0.21's browser build with the standard Helvetica fonts, and ExcelJS's browser build. Both versions were already in the project; nothing was upgraded.

### 4. Smaller additions
- **Assistant limit (my decision, as I said I would flag).** You never answered the stage 5 question, so I added a database-backed limit: 30 questions per person per minute, with the API server's message.
  - Uploads keep their 40 per 10 minutes, now counted once per stored file.
  - The counters live in `private.rate_limits`, which signed-in users cannot read.
  - To remove it, delete the `consume_rate_limit` call in `lib/edge-functions/src/reports.ts`.
- **Legacy mileage endpoints.**
  - `GET /mileage` (one row per journey, at the year's average rate) is now in the `reports` function.
  - `POST /mileage` is in the adapter.
  - Neither current screen uses them; they are kept for older app versions.
- **Import review choices** are saved in one call, `set_import_decisions`: checked, members only, "review" imports only.
- **Fix to the web page wording:** "LECOVA reads them on its own server" became "LECOVA reads them itself", which is true for both backends.
  - The mobile scan screen still says "on its own server"; it changes with the mobile work in stage 8.

## Database changes (`20261221180000_web_app_support.sql`, new; no existing data touched)
- `private.rate_limits` table, and the functions `private.hit_rate_limit` and `public.consume_rate_limit` (assistant only).
- `record_upload_check` recreated so that it counts uploads.
- `public.set_import_decisions(batch, rows)`.
- `public.log_export(business, entity, id, details)`: members only, and only download entries.

## Tests and results (all against dummy data)

| Suite | Result |
|---|---|
| Database (pgTAP), 7 files, incl. new `07_web_app_support` | **332/332** |
| API server (Express) | **63/63** (unchanged after the export/PDF refactor) |
| **New: request-by-request comparison** — API server vs the Supabase adapter, same 107 requests | **107/107 identical** |
| **New: list cross-check** — database lists and rules vs `lib/contracts` / `lib/doc-parsing` | **17/17** |
| Reports function vs API server (stage 5) | 42/42 identical |
| Security (stage 4–6) | 44/44 |
| Upload intake (stage 6) | 37/37 |
| OCR (stage 6), server / web / mobile | 64/65 fields each, identical on all three |
| Web app in Chromium on Supabase — all 14 pages | no errors |
| Web app actions on Supabase (below) | all pass |
| Web app in default mode (Express + dev sign-in) | works; no Supabase calls |
| Assistant limit through the function | refused with 429 and the API server's message past 30 in a minute |
| Type check (whole repository, now incl. `lib/supabase-api`) | clean |
| Web build: default mode and Supabase mode | both OK; no service-role key in either |
| Mobile `expo export`: android, ios, web | OK |

**The comparison (`artifacts/api-server/test-parity/`)**
- Each request goes to the API server and to the adapter, each with its own fresh dummy user.
- Ids, timestamps and emails are normalised; everything else must be equal.
- Coverage:
  - onboarding;
  - contacts and vehicles;
  - transactions (validation errors, possible duplicates, search and filters, soft delete);
  - journeys (odometer, private trips, offline retry with `clientRef`);
  - invoices (create, edit, PDF, sent, part payment, overpayment refused, copy, void);
  - platform earnings (duplicates, matching and reconciliation);
  - recurring items;
  - uploads (duplicate file, text-PDF reading, disguised file, missing file);
  - statement import (review choices, export, commit);
  - every report and the assistant;
  - all 10 exports.
- Files are compared by content: CSV text, every Excel cell with its formats and widths, and the PDF text and page count.
- The first run found two real differences, both now fixed in the adapter:
  1. the duplicate-transaction warning lacked two fields inside `details`;
  2. some database error codes (for example `invalid`) differ from the API server's `bad_request`.

**Browser actions on Supabase, all passing**
- Sign-up for an address that wasn't invited is refused with the invite-only message.
- Wrong password message; sign in and sign out.
- Add and search a transaction; add a journey.
- Create an invoice, download its PDF, mark it sent, record a payment.
- Transactions CSV, mileage Excel and profit-and-loss CSV downloads.
- Upload a receipt: read on the device, the dummy supplier and date are filled in, then confirm. View the original.
- A disguised HTML "PNG" is refused before upload.
- Statement CSV: 30 rows read, choices saved, 29 imported.
- Assistant answer.

## Known limitations
- **Not tested with real email.** Locally, confirmation and reset emails go to Supabase's built-in test mailbox. Real sending needs SMTP, which is part of stage 12; I'll present free options then.
- **Timing of the limits.** They use fixed windows, as the API server's do, so a burst at the edge of a minute can reach up to 60.
- **Equal records.** Lists sort as the API server does. Where two records have the same date and time, the Supabase side adds an id tie-break, so their order is stable but may differ from the old API's. The comparison avoids such ties.
- **Speed.** The exports bundle is about 3.5 MB because PDFKit, its fonts and ExcelJS are included. It ran fine locally; start-up time on the hosted project will be measured in stage 10.

## Environment variables (names only, no values)
- **Web app (build time), all optional:**
  - `VITE_DATA_BACKEND`: `supabase` to use Supabase; otherwise Firebase/Express.
  - `VITE_SUPABASE_URL`.
  - `VITE_SUPABASE_ANON_KEY`: the public anon key only. Never put the service-role key in the web app.
- **Functions:** no new secrets. `exports` uses the standard `SUPABASE_URL` and `SUPABASE_ANON_KEY`, plus `ALLOWED_ORIGINS` as before.
- **Comparison tests (local only):** `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` (local stack values; the tests refuse any non-local URL), plus `PARITY_FIXTURES` (the stage 6 dummy documents folder).

## Files
- **New package:** `lib/supabase-api`: `index.ts` (the adapter), `errors.ts`, `rows.ts`.
- **New function:**
  - `lib/edge-functions/src/exports.ts`, `src/shared/params.ts`, `src/pdfkit-browser.d.ts`;
  - `supabase/functions/exports/index.ts` and its `config.jsonc` entry.
- **Changed function:** `reports.ts` (legacy mileage list, assistant limit); `shared/http.ts` lets the browser read download file names.
- **Migration:** `supabase/migrations/20261221180000_web_app_support.sql`.
- **Database tests:** `supabase/tests/database/07_web_app_support.test.sql`.
- **API server:**
  - `services/export-sheets.ts` and `services/invoice-pdf.ts` (moved, not changed);
  - `routes/reports.ts`, `imports.ts`, `invoices.ts`, `services/invoices.ts` and `lib/tabular.ts` now use them;
  - `test-parity/` with `vitest.parity.config.ts`, run with `pnpm --filter @workspace/api-server run test:parity`.
- **Web app:**
  - `src/lib/supabase.ts`, `src/lib/auth-backends.ts` (new);
  - `src/lib/auth.tsx`, `src/lib/api.ts`, `src/pages/auth-gate.tsx`, `src/App.tsx`, `src/pages/documents.tsx` (wording).
- **Root:** `typecheck` now covers `lib/supabase-api`.

## Rollback
Local only. Run `git revert <this commit>`, then `pnpm install` and `supabase db reset`.

Without reverting:
- Leave `VITE_DATA_BACKEND` unset (the default) and the web app runs on Firebase/Express as before.
- **Assistant limit only:** remove the `consume_rate_limit` call in `reports.ts` and rebuild the functions.

Nothing hosted exists, and no real data was used.
