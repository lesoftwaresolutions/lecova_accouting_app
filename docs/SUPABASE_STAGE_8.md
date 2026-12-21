# LECOVA Supabase — Stage 8 report: the phone app on Supabase

Everything here ran locally against the local Supabase stack, with dummy data only. Nothing was deployed, no beta user was invited or moved, the hosted LECOVA project was not touched, and LHR was never accessed.

## What changed

### 1. The phone app can run on Supabase (a third, opt-in mode)
- The build setting `EXPO_PUBLIC_DATA_BACKEND` now has three values:
  - **unset**: Firestore, exactly as the current beta uses it. This is still the default.
  - **`api`**: the Express API server (stage 5–6).
  - **`supabase`**: new. Uses Supabase Auth, the database, Storage and the Edge Functions, with `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_SUPABASE_ANON_KEY`.
- In Supabase mode every screen goes through the same shared package as the web app, `lib/supabase-api`. The screens did not need rewriting: they call the same paths and receive the same responses and error codes as from the API server.
- A `supabase` build that lacks its URL or key shows a "Connect LECOVA's Supabase project" screen. It **never falls back to Firestore**, so records can't end up in the wrong place by accident.

### 2. Sign-in with Supabase Auth (`providers/auth-provider.tsx`, `app/(auth)/index.tsx`)
- The screens look the same. In Supabase mode:
  - sign-in uses email and password;
  - sign-up is checked against the invite list by Supabase *before* any account is created, and an address that hasn't been invited gets the invite-only message;
  - when email confirmation is on, sign-up says "We sent a link…" and returns to sign-in;
  - signing in before confirming shows a clear message and a "Send the confirmation link again" button;
  - a new "Forgot password?" link sends a reset email. The link opens the LECOVA web app's stage 7 "choose a new password" screen.
- Supabase error codes now have plain-English messages: wrong password, not confirmed, already registered, weak password, too many attempts, network error. The Firebase messages are unchanged.
- The business name typed at sign-up is kept with the account, so the "Set up your business" screen is filled in even if the person confirms their email on another device.
- Signing out also clears the app's cached business and data.
- The Firebase and API-server sign-in paths are unchanged. Screens now receive a neutral `{uid, email, emailVerified}` user object in all modes, which is the only part of the Firebase user they used.

### 3. Sessions are kept securely on the phone (`lib/supabase.ts`, `lib/chunked-store.ts`)
- Only the sign-in session is stored on the device. It goes in the phone's keychain/keystore through **expo-secure-store**, which is included in Expo Go.
- SecureStore holds about 2 KB per entry, and a Supabase session is about 1.9 KB locally and larger on the hosted project. It is therefore split into numbered pieces, and all of them are deleted on sign-out.
- No financial records are stored on the phone. They stay in the in-memory cache, as before.
- The session refreshes itself while the app is open and pauses refreshing when the app goes to the background.

### 4. Receipts and statements: uploaded to private storage, read on the phone
- Uploads go to the business's private Storage folder through the stage 5 `documents-intake` check: file type sniffing, size limit, duplicate detection and the upload rate limit.
- **Decision for you to review:** in Supabase mode, a **photo** is saved as a JPEG and shrunk if it is wider than 2,200 px before upload. Small photos are not enlarged. This keeps receipts readable and uses less of the free 1 GB Storage allowance; the full-size original is not kept. PDFs and other files upload unchanged. It is a one-line change to switch off (`MAX_PHOTO_WIDTH` in `lib/api.ts`).
- Reading uses the same on-device reader as stage 6, with the bytes that were uploaded. If `EXPO_PUBLIC_DOCUMENT_READER_URL` isn't set, the upload still works and the person types the details in.
- The scan screen wording now says what actually happens in Supabase mode: "LECOVA reads it on this phone, saves the image to your private storage and waits for you to check." The API-server wording is unchanged.

### 5. Shared package made platform-neutral (`lib/supabase-api`)
- Uploads and the reader now work with plain bytes rather than browser `File` objects, so the same code runs in the browser and in React Native. The web app passes its files through a small wrapper and behaves exactly as before; this is checked by the stage 7 browser tests below.
- New upload form for phones: `{ upload: { fields, file: { name, size, bytes() } } }`. The size is checked again after reading.

### 6. Fixes found while testing
- **Web build of the phone app: reading a document could wait for ever.**
  - The web export pre-renders the hidden reader frame into the page HTML. The frame could load and announce "ready" before the app was listening, and every read then waited indefinitely.
  - The frame is now created only after the app is listening (`components/DocumentReaderHost.web.tsx`).
  - This affected the phone app's web build in every mode. Real phones use a WebView and were not affected.
- **Sign-in on the web build of the phone app sometimes showed a blank page.** After sign-in it redirected twice ("/" and then the tabs), and the web build doesn't follow the second redirect. Sign-in now goes straight to the right screen.
- **Dashboard "recent activity" order** could differ between the API server and Supabase for records created at the same moment, such as one bulk insert. Both now break ties by record id. This showed as 40/42 in one edge comparison run; it is now 42/42 three times running. Only the order of same-moment records is affected.

## Database changes
None. No migration was added in stage 8.

## Tests and results (all against dummy data, local only)

| Suite | Result | Notes |
|---|---|---|
| **Phone app on Supabase** (Expo web export, Pixel 7 size, Chromium) | **26/26** | `artifacts/lecova-mobile/test/e2e-supabase.cjs`, from a fresh `supabase db reset`. Covered: wrong password; uninvited sign-up refused; sign-in; session survives reload; add expense; add vehicle; add journey; create invoice and mark sent; platform statement; scan a receipt photo (read on device: £26.48), then confirm; CSV statement import (30 lines; every line waits for a decision; 2 imported and 28 skipped, checked in the database); assistant; home figures; sign out removes the stored session; Bob can't see Alice's records or invoices; no 5xx errors; no page errors. 28 different Supabase endpoints were used. |
| Phone helpers (Node) | 10/10 | `test/native-helpers.test.mts`: chunked session storage under SecureStore's limits (real local session, sign-out removes every piece, non-ASCII text) and base64 for every padding case plus a 15 MB file. |
| Firestore mode (default) | builds; unchanged | Web export shows the same Firebase setup screen as before, with no Supabase requests. Android export OK. |
| API-server mode | builds | Web export OK. |
| Supabase mode builds | web, Android and iOS exports OK | Android bundle 7.4 MB, against 7.3 MB in Firestore mode. supabase-js is included in every mode's bundle but inactive outside Supabase mode. |
| Secret scan of all 8 builds | clean | No service-role key anywhere. The public anon key appears only in the 4 Supabase-mode builds (web app and phone), as intended. |
| Web app on Supabase (stage 7 browser tests) | 14/14 pages, 17/17 actions | Re-run because the shared package changed. Every page and action, including receipt reading, "view original", disguised file refused, statement import, PDF and Excel downloads. |
| Adapter vs Express comparison | **129/129** | 112 requests, 5 of them new phone-style uploads (photo, text PDF read with total and date checked, disguised file, no file, CSV import), plus the 17 list cross-checks. |
| Database tests (pgTAP) | 332/332 | Unchanged. |
| API server tests | 63/63 | Includes the tiebreak change. |
| Edge vs Express comparison | 42/42 | Three consecutive runs after the tiebreak fix. |
| Function security | 44/44 | |
| Upload intake | 37/37 | |
| OCR accuracy | 64/65 (98.5%) | Server, web and phone results identical, as in stage 6. |
| Type check (whole repo) | clean | |

## Known limitations
- **Not tested on a real phone or in the Expo Go app itself.** All phone testing used the phone app's web export at a phone screen size, the native Android/iOS bundle builds, and Node tests of the storage and encoding helpers. A check on a real device with Expo Go is still needed. That needs a reachable Supabase project (stage 10) or a tunnel to a local one.
- The online `expo install --check` couldn't run (expo.dev is blocked here). The offline list confirms that `expo-secure-store` 58.0.4 matches Expo Go SDK 58 (`~58.0.2`). `react-native-url-polyfill` is plain JavaScript, with no native code.
- The phone app's web export logs a React "hydration" warning (#418) when a signed-in person reloads a page. React redraws the page itself and everything works. It does not happen in the development server or on phones, which have no pre-rendered HTML.
- The importer still asks for a decision on every line before importing, as the API server does. On a phone, a 30-line statement means 30 taps. This is unchanged behaviour; a "skip the rest" button could be added later if you want it.
- Password reset from the phone opens the web app to choose the new password. There is no in-app reset screen yet.
- Firestore beta users are not affected and were not moved. That is stage 9 (check) and stage 12 (approved migration).

## Environment variables (names only, no values)
- Phone:
  - `EXPO_PUBLIC_DATA_BACKEND=supabase`
  - `EXPO_PUBLIC_SUPABASE_URL`
  - `EXPO_PUBLIC_SUPABASE_ANON_KEY` (the **anon** key only)
  - `EXPO_PUBLIC_DOCUMENT_READER_URL`
- Web (stage 7): `VITE_DATA_BACKEND=supabase`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
- `docs/ENVIRONMENT_VARIABLES.md` now lists all of these.
- The service-role key must never be put in either app.

## New packages (phone app only)
| Package | Version | Why | Expo Go |
|---|---|---|---|
| `@supabase/supabase-js` | 2.100.x | Supabase client (already used by the web app) | Pure JS |
| `expo-secure-store` | 58.0.4 | Keep the sign-in session in the keychain/keystore | Included in Expo Go |
| `react-native-url-polyfill` | 4.0.0 | A complete URL implementation that supabase-js needs on React Native. Loaded only in Supabase mode. | Pure JS |
| `@workspace/supabase-api` | workspace | Shared adapter | — |

No Expo, React Native or other major upgrade. The lockfile only adds these packages. All are free, with no paid service.

## Files
- **Phone, new:**
  - `lib/supabase.ts` (client, session storage, foreground refresh)
  - `lib/chunked-store.ts`
  - `lib/base64.ts`
  - `test/native-helpers.test.mts`
  - `test/e2e-supabase.cjs`
- **Phone, changed:**
  - `providers/auth-provider.tsx`
  - `app/(auth)/index.tsx`
  - `app/scan.tsx` (wording)
  - `components/lecova-ui.tsx` (setup screen per mode)
  - `components/DocumentReaderHost.web.tsx` (fix)
  - `lib/api.ts` (Supabase routing, photo preparation, upload)
  - `lib/document-reader.ts` (`deviceReader`)
  - `package.json`
- **Shared:**
  - `lib/supabase-api/src/index.ts` (bytes-based uploads and reader)
  - `artifacts/uk-sme-accounting/src/lib/api.ts` (passes bytes to the browser reader)
  - `artifacts/api-server/test-parity/adapter.parity.test.ts` (phone upload cases)
- **Tiebreak:** `artifacts/api-server/src/services/ledger.ts` and `lib/edge-functions/src/shared/supabase-source.ts`.
- **Docs:** this file and `docs/ENVIRONMENT_VARIABLES.md`.

## How to run the phone test locally
1. `supabase start`, `node lib/edge-functions/build.mjs`, `supabase functions serve`, then `supabase db reset`.
2. Export the phone app's web build in Supabase mode, with the local URL and anon key from `supabase status`:
   ```
   EXPO_PUBLIC_DATA_BACKEND=supabase EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 EXPO_PUBLIC_SUPABASE_ANON_KEY=<local anon key> EXPO_PUBLIC_DOCUMENT_READER_URL=http://127.0.0.1:19940/ocr/engine.html npx expo export --platform web --output-dir <dir>
   ```
3. Copy `artifacts/uk-sme-accounting/public/ocr` into `<dir>/ocr`, and serve `<dir>` on port 19940.
4. Run `FIXTURES=<ocr fixtures dir> node artifacts/lecova-mobile/test/e2e-supabase.cjs`.

## Rollback
- **Nothing to undo in any database.** No migration was added and no hosted project was touched.
- **Without changing code:** leave `EXPO_PUBLIC_DATA_BACKEND` unset (Firestore, today's beta) or set it to `api`. The Supabase code is then inactive.
- **To remove the work:** revert the stage 8 commit (`git revert <stage-8 commit>`), then run `pnpm install` to drop the three phone packages. Stages 1–7 are not affected.
- **To keep everything except the photo shrinking:** remove the resize branch in `uploadFromPicked` (`lib/api.ts`).
