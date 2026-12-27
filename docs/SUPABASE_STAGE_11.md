# Stage 11: remove Firebase, Replit PostgreSQL and the Express API server

Date: 27 December 2026. Branch `lecova-supabase`. Local work only: no deploy, no
hosted change, no real data, no invites.

## What changed

LECOVA now has one backend, the LECOVA Supabase project. The web app and the
phone app no longer contain Firebase, the Express API server or the Replit
PostgreSQL database, and no setting switches back to them.

1. **The shared accounting engine moved** from `artifacts/api-server/src` to a
   new package, `lib/accounting-core`. It covers reports, the assistant, exports
   and invoice PDFs. The 11 files were moved with git, so their history is kept.
   Only their import lines changed. The drizzle row types were replaced by plain
   types (`records.ts`), generated from the drizzle schema before it was removed.
   The Edge Function bundles built from the new package are **identical** to the
   stage 10 bundles. The only differences are file-path comments and one unused
   ExcelJS import. So the hosted functions did not need redeploying.
2. **The old server's answers were recorded before it was removed**, so the
   Supabase side can still be checked against them:
   - `lib/supabase-api/test/express-reference.json`: 112 API answers from the
     129-check comparison that passed 129/129 just before. The other 17 checks
     never used the server.
   - `supabase/tests/functions/parity/express-reference.json`: 42 report
     answers (42/42 identical just before). 18 of them change with today's date
     or list records with new ids on every reset. That was found by moving the
     engine's clock from −300 to +1,200 days: the same 9 cases changed every
     time. Those 18 are compared by shape; the other 24 must match exactly.
   - `lib/ocr-engine/test/server-reference.json`: the server's readings of the
     17 dummy documents.
3. **The web app** (`artifacts/uk-sme-accounting`) uses Supabase Auth and the
   Supabase data layer only. These were removed:
   - Firebase sign-in, the developer email bypass and `VITE_DATA_BACKEND`;
   - the `/api` fetch path and the `/api` dev proxy;
   - the `firebase` and `api-client-react` packages.

   The settings page now says the password is managed by Supabase Auth.
4. **The phone app** (`artifacts/lecova-mobile`) uses Supabase only. These were
   removed:
   - Firestore storage, Firebase sign-in and the API-server mode;
   - `EXPO_PUBLIC_DATA_BACKEND` and `EXPO_PUBLIC_API_URL`;
   - `firebase.json`, `firestore.rules` and `firestore.indexes.json`;
   - the `firebase` package.

   Screens that showed different text for the old modes now show the Supabase
   text, which they already showed with Supabase on. The setup screen lists the
   two Supabase settings. The phone still runs in **Expo Go**: no native module
   was added.
5. **Deleted:**
   - `artifacts/api-server`, including its Replit "api" artifact;
   - `lib/db` (drizzle and Replit PostgreSQL);
   - `lib/api-client-react`, the generated client for the old server, which
     nothing used any more;
   - the Firestore migration and count tools in `scripts`, which you said in
     stage 9 were not needed.
6. **Configuration:**
   - `.replit` no longer loads the `postgresql-16` module or the four public
     Firebase settings;
   - `scripts/post-merge.sh` no longer runs `db push`;
   - the drizzle catalog entry and the drizzle-kit override were removed.

   The lockfile lost **196 packages and gained none**; no existing version
   changed. Firebase, Express and drizzle no longer appear in it.
7. **Docs:** `replit.md`, `docs/ENVIRONMENT_VARIABLES.md`, the mobile README and
   a note in `docs/MIGRATION_RUNBOOK.md`.

**Not changed:**
- the database schema and migrations, and the hosted Supabase project;
- the Firebase project itself, and the Replit database and its secrets (the
  code no longer uses them; deleting them is your choice);
- the LHR project;
- branding, screens and features.

## Tests (all local, dummy data)

| Check | Result |
|---|---|
| Database tests (pgTAP) | 332/332 |
| Security and isolation (Edge Functions, RLS, storage) | 44/44 |
| Document intake | 38/38 |
| Data layer vs the old server's recorded answers | 112/112 + list cross-check 17/17 (130 tests) |
| A planted 1p change in the record | caught (the check can fail) |
| Reports vs the recorded answers | 42/42 (24 exact, 18 by shape) |
| A planted change in the report record | caught |
| Receipt and statement reading, web and phone | 64/65 fields, same as before |
| Phone app, full journey (sign-in to sign-out) | 27/27 |
| Phone native helpers | 10/10 |
| Web app pages / actions | 14/14 / 17/17, no server or page errors |
| Expo Go bundles (iOS, Android) | both build |
| Type check, whole workspace | clean |
| Function bundles vs stage 10 | same code |
| Keys and passwords in builds and tracked files | none (only the public key in builds) |

Built size:

| Bundle | Stage 10 | Stage 11 |
|---|---|---|
| Web JavaScript | 877 KB | 818 KB |
| Phone web main bundle | 2.9 MB | 1.9 MB |
| Phone iOS bundle | 6.3 MB | 5.6 MB |

## How to run the checks

With the local stack running (`supabase start`, `supabase functions serve`,
and keys from `supabase status`):

- `supabase test db`
- `node supabase/tests/functions/security.mjs` and
  `lib/ocr-engine/node_modules/.bin/tsx supabase/tests/functions/intake.mts`
- `SUPABASE=<cli> bash supabase/tests/functions/parity/run.sh`
- `PARITY_FIXTURES=<dummy documents> pnpm --filter @workspace/supabase-api run test:reference`
  (make the documents with `lib/ocr-engine/test/fixtures.mts`)
- `bash lib/ocr-engine/test/run.sh`
- the phone and web browser checks as in stages 7 and 8, without
  `VITE_DATA_BACKEND` or `EXPO_PUBLIC_DATA_BACKEND`, which are no longer read.

## Remaining problems

- **The recorded answers are now fixed.** If a report is changed on purpose,
  its recorded answer must be updated in the same change, after checking it by
  hand. There is no second implementation left to compare with.
- **18 report answers and two dashboard fields** depend on today's date, so they
  are compared by shape only. Those fields are the period and the filing
  deadline.
- **Old secrets in Replit:** Firebase and `DATABASE_URL` values may still be set
  in Replit Secrets. They are unused now and can be deleted there; I did not
  touch them.
- **Not yet done:** a test on a real phone in Expo Go, and the stage 12 items
  (invites, email sending, launch settings, admin email, scheduled cleanup).

## Rollback

- **Nothing to undo in any database or hosted service.** No migration was
  added and the hosted project was not touched.
- To undo stage 11, revert its commit (`git revert <stage-11 commit>`), then
  run `pnpm install`. That restores the API server, `lib/db`, Firebase and the
  old modes exactly as at stage 10.
