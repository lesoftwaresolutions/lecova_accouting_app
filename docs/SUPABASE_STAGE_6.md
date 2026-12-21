# LECOVA Supabase — Stage 6 report: reading receipts and statements on the device, and checking uploads on the server

Local development only. Nothing was sent to the hosted Supabase project, and every document used was a generated dummy.

## What changed

### 1. Documents are now read on the phone or in the browser, not on a server
Today the Express server reads receipts and statements with Tesseract OCR, pdf.js and ExcelJS. Supabase Edge Functions cannot do this, for three reasons:
- **CPU limit.** The free plan allows 2 seconds of CPU per request, and one receipt photo takes 1–2 s of OCR on a fast desktop.
- **Cost.** A paid OCR API would break the £0 budget.
- **Privacy.** On the device, the receipt never has to be sent anywhere to be read.

The same reading code (`lib/ocr-engine`) now runs inside a small self-hosted page, `ocr/engine.html`, served by the web app:
- **Web app:** a hidden iframe from the same website (`artifacts/uk-sme-accounting/src/lib/document-reader.ts`).
- **Mobile app:** a hidden WebView (`artifacts/lecova-mobile/components/DocumentReaderHost.tsx`, plus `lib/document-reader.ts`).
  - It uses only `react-native-webview`, `expo-image-manipulator` and `expo-file-system` at the versions Expo SDK 58 includes, so **it works in Expo Go and no custom development build is needed**.
  - Photos are scaled to at most 2,200 px and saved as JPEG on the phone before reading. This also converts iPhone HEIC photos, which the server could not read.
- **Lock-down:** the page's security policy is `connect-src 'self'`, with no outside scripts or fonts, so it cannot send a document anywhere. Its replies go only to the same website, or to the app's WebView. The test confirmed that another website's iframe got no reply.

The rule-based parsers that turn text into "date, total, VAT" or statement rows moved into a shared package, `lib/doc-parsing`. The server, the device and the Edge Function now run the same code. The server's old paths still work and re-export the shared code.

**Download size.** The first read on a device downloads about **7 MB**:
- one 3.7 MB OCR core, picked to suit the device's processor (three versions are shipped, about 11 MB in all);
- 2.8 MB of English language data;
- about 0.3 MB of page code.

pdf.js (1.4 MB) loads only for PDFs, and ExcelJS (0.9 MB) only for Excel files. Browsers cache all of these, so later reads download nothing. `warmUpReader()` / `readerClient.warmUp()` can start the download before the user picks a file.

**Not wired in yet.** The scan and import screens still use the current server path. They switch to the on-device reader in stage 7 (web) and stage 8 (mobile). On mobile the reader is mounted at the root, and it renders nothing unless `EXPO_PUBLIC_DOCUMENT_READER_URL` is set.

### 2. The server checks every upload before it becomes a document (`20261221170000_upload_checks.sql`, new `documents-intake` function)
- The app uploads the file to the private Storage bucket, then calls `documents-intake`.
- The function downloads the file **as that user**, so the RLS rules apply, and checks the first bytes ("magic bytes") rather than trusting the file name or the type the app claims.
- **Accepted for receipts:** JPEG, PNG, WebP, TIFF, HEIC/HEIF and PDF.
- **Accepted for bank statements:** CSV, Excel (.xlsx) and PDF.
- **Stricter than the current server:**
  - a ZIP renamed to `.xlsx` is refused;
  - workbooks containing macros, programs or ActiveX controls are refused;
  - a "CSV" containing HTML or script markup is refused.
- A refused file is deleted from Storage at once.
- The function computes the SHA-256 itself and records it in a private table with the type and size.
- `register_document` now accepts only files that passed this check, uploaded by the same person. Otherwise it returns 409 `not_checked`. The size, type and hash come from the check; the values the app sends are ignored.
- Reading results are saved through a new `save_document_extraction` function. It applies these rules:
  - only an owner or editor can save;
  - the document must still be awaiting review;
  - the result must be well-formed and at most 256 KB.

  Signed-in users can no longer write those columns directly.
- **Performance:** three 14 MB uploads were checked in 0.18–0.29 s each, with no CPU warnings.

### 3. Bug fixed in the platform-statement reader (affects the current app too)
A statement period written as "01/09/2025 - 07/09/2025" lost its second date, because only the first date on a line was read. Every date on the line is now collected, and a test covers it.

## Tests and results

| Check | Result |
|---|---|
| Database tests (pgTAP), including 42 new tests in `06_upload_checks.test.sql` | **297 / 297 pass** |
| API server tests (Vitest), including the new `file-type.test.ts` | **63 / 63 pass** |
| Upload intake over HTTP (`supabase/tests/functions/intake.mts`) | **37 / 37 pass** |
| Stage 5 security checks (`security.mjs`), now registering through intake | **44 / 44 pass** (one new check: direct registration is refused) |
| Report parity: Edge Function vs the API server (`parity/run.sh`) | **42 / 42 identical** |
| Type check of every package (`pnpm run typecheck`) | **clean** |
| Mobile bundles: `expo export` for Android, iOS and web | **all three build**. The bundles contain the reader client only, with no OCR engine (6.6 MB). |
| Web app production build | **builds**, with the reader in `dist/public/ocr` |
| Reading accuracy, 17 dummy documents (`lib/ocr-engine/test/run.sh`) | see below |

Reading accuracy. The documents were 10 receipt photos in different styles, a text PDF and a scanned PDF receipt, a delivery-platform statement, and bank statements as CSV, Excel, text PDF and scanned PDF.

| Path | Fields correct |
|---|---|
| Current server (Express) | 64 / 65 (98.5%) |
| On device: web iframe | 64 / 65 (98.5%), **identical to the server on all 17** |
| On device: mobile WebView (phone-sized Chromium with a stand-in for the WebView bridge) | 64 / 65 (98.5%), **identical to the server on all 17** |

**Timing:**
- the engine starts in about 0.4 s;
- a photo reads in 0.9–2.0 s;
- PDFs, CSV and Excel files read in under 0.2 s.

The real web client was also tested end to end on the Vite dev server:
- a fuel receipt, a phone-style photo, a PDF, a CSV and an Excel file were all read correctly;
- an HTML file named `.jpg` was refused;
- the reader made no outside requests. The only outside requests on that page were the existing app's Google Fonts.

## Known limitations
- **Scanned (image-only) bank-statement PDFs:** only 15 of 30 rows come out right, on every path, including today's server. The existing parser cannot tell money in from money out in OCR text, and OCR misreads some digits (for example "07/69/2025"). CSV, Excel and text PDFs are 30/30. I recommend working out direction from the running balance in a later stage. Until then, the app should suggest downloading the CSV or Excel export from the bank.
- **Not tested on a real phone.** This container has no phone, so Expo Go was tested with headless Chromium emulating a Pixel 7. To try it yourself:
  1. Run the web app (`pnpm --filter @workspace/uk-sme-accounting run dev`). This builds the reader first.
  2. Set `EXPO_PUBLIC_DOCUMENT_READER_URL=http://<your computer's LAN address>:<web port>/ocr/engine.html` for the mobile app, and start Expo Go on the same Wi-Fi.
  3. The reader mounts silently. Stage 8 adds the screens that use it.
- On the **Expo web** build, the reader only answers when it is served from the same website as the app (its replies are same-origin only). This applies to the mobile app's web export only, not the main web app.
- The local Edge runtime logged one "CPU soft limit" for a `reports` worker after about 25 back-to-back parity requests. It replaced the worker, and every answer was still correct. Per-request CPU will be measured on the hosted project in stage 10.

## Environment variables (names only)
- Mobile: `EXPO_PUBLIC_DOCUMENT_READER_URL` (new, optional). This is the reader page's address on the web app, for example `https://<web app>/ocr/engine.html`.
- No new secrets. `documents-intake` uses the standard `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`, which Supabase provides to functions. The service-role key is used only inside the function.

## Files
- **New packages:**
  - `lib/doc-parsing`: shared parsers, file-type detection, CSV decoding, PDF line building;
  - `lib/ocr-engine`: the reader page, its bridge, the client, `build.mjs`, and tests in `test/`.
- **New function:** `lib/edge-functions/src/documents-intake.ts`, plus `supabase/functions/documents-intake/index.ts` and its entry in `supabase/config.jsonc`.
- **Migration:** `supabase/migrations/20261221170000_upload_checks.sql`.
- **Database tests:** `supabase/tests/database/06_upload_checks.test.sql` (new); `04_storage.test.sql` (adjusted, because registering now needs a check).
- **HTTP tests:** `supabase/tests/functions/intake.mts` (new); `security.mjs` (now registers through intake).
- **API server:**
  - parsers moved, with re-export shims left at the old paths;
  - `ocr.ts`, `imports.ts`, `documents.ts`, `categories.ts` and `periods.ts` use the shared package;
  - new `test/file-type.test.ts`.
- **Web app:**
  - `src/lib/document-reader.ts`;
  - `dev` and `build` now run `build:reader` first;
  - `public/ocr/` is generated and gitignored.
- **Mobile app:**
  - `lib/document-reader.ts`, `components/DocumentReaderHost.tsx` and `DocumentReaderHost.web.tsx`;
  - mounted in `app/_layout.tsx`;
  - three Expo SDK 58 packages added: `react-native-webview` 14.0.1, `expo-image-manipulator` ~58.0.16 and `expo-file-system` ~58.0.13.
- **Root:** `typecheck` now also covers `lib/edge-functions` and `lib/ocr-engine`; `.gitignore` gained `artifacts/uk-sme-accounting/public/ocr/`.

## Rollback
Local only. Run `git revert <this commit>`, then `pnpm install` and `supabase db reset`.

Partial rollback:
- **Upload checks only:** delete `20261221170000_upload_checks.sql`, the `documents-intake` entry in `config.jsonc` and `supabase/functions/documents-intake/`, then run `supabase db reset`. `register_document` then returns to its stage 4 form.
- **On-device reader only:** remove `<DocumentReaderHost />` from `app/_layout.tsx` and the `build:reader &&` prefix from the web app scripts. No screen uses the reader yet.
- **Parser move:** the shims keep every old import path working, so the API server behaves as before, except for the platform-period fix.

Nothing hosted exists, and no real data was used.
