# LECOVA development report, 2026-12-21

- Branch: `lecova-stage-dev`.
- Starting point: tag `baseline-pre-claude-2026-12-21`, which is the uploaded ZIP exactly as received.
- A separate untouched copy of the ZIP was kept outside the repository.
- Nothing has been deployed, published, migrated on live data, bought or activated.

## 1. Audit findings (starting point)

- **Two separate data stores.**
  - The web app used PostgreSQL with seeded demo data and had no sign-in, so every visitor saw the same records.
  - The mobile app (Expo) used Firebase Auth plus Firestore under `users/{uid}`.
  - They did not sync.
- **Web app security.** The API had no authentication or per-user isolation, so it was not safe for real financial data.
- **Mileage.** Mobile hard-coded 45p/25p for every journey and had no vehicle types. Bicycles would have been given a car rate.
- **Missing features.** Receipt OCR, bank import, platform earnings, invoices UI, reports, the assistant and audit logs did not exist.
- **What worked.** The Firestore security rules were sound (owner-only access with field validation). The marketing site was separate and has not been changed.

## 2. What changed, by stage

| Stage | Commit | Summary |
|---|---|---|
| Baseline | d5c3567 | Added your instruction documents. No code changes. |
| Database | bf1c3bf | Additive schema: members/roles, invites, vehicles, documents, imports, platform earnings, recurring items, audit log, idempotency keys, soft delete. SQL migration and rollback in `lib/db/migrations/`. |
| Contracts | cda99d5 | `lib/contracts`: shared types, validation and UK reference data for API, web and mobile. |
| API | d8fbe84, d43bce4 | Firebase ID-token verification (free, no Admin SDK key needed), invite-only gate, verified email, per-business isolation, roles, rate limits, upload checks by file content, encrypted file storage, audit log. Plus every feature in `FEATURE_PARITY.md`. |
| Workspace | 42cdb4c | Restored `pnpm-workspace.yaml` after a tool rewrote it. The security comments and catalog are exactly as you had them. |
| Web app | 2bd6b37 | Firebase sign-in and invite gate, business switcher, and new pages for invoices, contacts, documents/OCR, imports, platforms, reports, assistant and settings. The existing VAT/payroll demo pages are kept. |
| Mobile | a7a533d | Optional shared-backend mode (off by default): account gate, scan receipt, import statement, invoices, platforms, vehicles, reports, assistant, retry-safe saves, duplicate warnings, a route guard, and the mileage rate corrected for 2026-27. |
| Migration tool | 9d06eb0 | Firestore → PostgreSQL in three steps: read-only export, dry-run plan, then an apply step that refuses to run without approval and writes a rollback file. |

The detailed file list is available in the app's Changes panel. In total: 109 files changed, mostly new files.

**Database changes.**
- Only `0001_shared_backend.sql`.
- Additive and reversible.
- Applied only to local databases. Never applied to the Replit database.

## 3. Tests and results

All tests used synthetic data only.

| Check | Result |
|---|---|
| API integration tests (Vitest, real PostgreSQL) | **57 / 57 pass**: auth and isolation, accounting, invoices, mileage and platforms, documents and imports, assistant |
| Migration tool tests (throwaway DB copy) | **2 / 2 pass**: plan writes nothing, apply is idempotent, rollback restores the original row counts |
| Typecheck, all packages | Clean |
| Web production build, API build | Succeed (the web build warns about bundle size only) |
| Web end-to-end (Playwright, 19 steps) | All pass: invite gate, onboarding, duplicates, invoices, receipt OCR (£24.00 and date read correctly), CSV import, e-bike warning, van mileage claim, platform match, P&L, tax summary, assistant, mobile viewport |
| Mobile | Typecheck clean and web bundle builds. In a browser smoke test, all screens load and signed-out users are redirected. **Not run on a phone or in Expo Go.** |
| Schema migration | Apply, rollback and re-apply all tested on a copy of the baseline schema |

Bugs found by the tests and fixed:
- The corporation tax period was wrong.
- The assistant missed "summarise" and read "July 2025" as 2026.
- Statement opening-balance lines were imported as transactions.
- A corrupt image crashed the OCR worker.
- Rate limiting did not key IPv6 addresses correctly.

## 4. Remaining problems and limits

- **Firestore beta data is not migrated.** Mobile stays on Firestore until you approve the migration (`MIGRATION_RUNBOOK.md`).
- **Mobile is untested on real devices.** The camera, file picker and secure behaviour need checking on iOS and Android.
- **Firebase sign-in tokens** are stored by the Firebase SDK in AsyncStorage on the phone. That storage is not encrypted. Financial records are not cached on the device.
- **OCR and scanned-statement accuracy** is unproven on real documents. Every result goes through a review step before saving.
- **The S3/R2 storage driver** has not been tested against a real bucket.
- **The web Firebase API key** is not in `.replit`. It must be added as a secret (see `ENVIRONMENT_VARIABLES.md`).
- **Tax figures are estimates.** No HMRC connection, MTD submission or filing exists, and none is claimed.
- **The assistant is rule-based.** It answers a fixed range of questions about your own records and says so when it cannot.

## 5. Rollback

- **Code.** Branch `lecova-stage-dev` is separate. Your original code is tag `baseline-pre-claude-2026-12-21`. To undo everything, do not merge the branch; to undo part of it, revert individual commits from the table above.
- **Database.** `lib/db/migrations/0001_shared_backend.rollback.sql`, or restore the `pg_dump` taken before applying.
- **Mobile.** Leave `EXPO_PUBLIC_DATA_BACKEND` unset, and the app behaves as before against Firestore.
- **Migration.** Each apply run writes its own rollback SQL. Firestore is never modified.

## 6. Approval needed before any of these

1. Applying `0001_shared_backend.sql` to the Replit database, after a backup.
2. Setting the production secrets: `FIREBASE_PROJECT_ID`, `STORAGE_ENCRYPTION_KEY`, `CORS_ORIGINS`, `BETA_ADMIN_EMAILS` and the web Firebase config.
3. Running the Firestore export and dry-run plan on real beta data, then reviewing the plan together before apply.
4. Switching mobile builds to `EXPO_PUBLIC_DATA_BACKEND=api`.
5. Any hosting move or deployment (`COST_PLAN.md`). No paid service has been started.
6. Pushing this branch to a private GitHub repository.
