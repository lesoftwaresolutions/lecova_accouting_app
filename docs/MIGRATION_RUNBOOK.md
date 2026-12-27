# LECOVA migration runbook

> **Historical record only. Do not follow these steps.**
>
> - Nothing in this runbook was ever run against live data.
> - The owner decided in stage 9 that no beta data is migrated, because Firebase held only dummy data.
> - Stage 11 removed everything it uses from the code: the API server, `lib/db`, the Replit PostgreSQL database, and the Firestore migration tools (`scripts/src/firestore-migration.ts`, `firestore-to-supabase.ts`, `firestore-counts.ts`). The files are in git history before stage 11.
>
> For the current backend:
> - database changes are the files in `supabase/migrations/`, tested with `supabase test db`;
> - backups are in `docs/BACKUP_AND_RESTORE.md`;
> - settings are in `docs/ENVIRONMENT_VARIABLES.md`.
>
> The sections below describe the retired Replit PostgreSQL route and are kept unchanged for reference.

## 1. Database schema: `lib/db/migrations/0001_shared_backend.sql`

The migration is additive only: new tables and new nullable or defaulted columns. Nothing is dropped and no existing data changes. It has been tested on a copy of the baseline schema: apply, roll back, apply again.

1. Back up first:
   ```bash
   pg_dump "$DATABASE_URL" -Fc -f lecova-before-0001.dump
   ```
   Check the backup file is not empty. If you cannot make a backup, stop.
2. Apply:
   ```bash
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f lib/db/migrations/0001_shared_backend.sql
   ```
3. Check that the API starts and that `GET /api/healthz` responds.
4. Rollback, which removes only what the migration added:
   ```bash
   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f lib/db/migrations/0001_shared_backend.rollback.sql
   ```
   This **deletes all data stored in the new tables**, so after real use, restore from the step 1 backup instead.

Existing demo rows have no business members, so new users cannot see them. They are kept as they are.

## 2. Mobile beta data: Firestore → PostgreSQL (`scripts/src/firestore-migration.ts`)

Firestore is only read and is never modified. The mobile beta keeps working on Firestore until you switch `EXPO_PUBLIC_DATA_BACKEND=api`.

1. **Prerequisites**
   - Migration 0001 is applied.
   - Every beta tester is on the invite list. Use web Settings → Beta invites.
   - A fresh `pg_dump` backup exists.
2. **Export.** This step is read-only and uses an account with Firestore read access:
   ```bash
   FIREBASE_PROJECT_ID=… FIRESTORE_ACCESS_TOKEN="$(gcloud auth print-access-token)" \
     pnpm --filter @workspace/scripts migrate:firestore export --out .data/migration/snapshot.json
   ```
   Compare the user count with the Firebase Auth user list. The snapshot holds private financial data: `.data/` is git-ignored, and you should delete the file when you are done.
3. **Dry run.** It writes nothing:
   ```bash
   DATABASE_URL=… pnpm --filter @workspace/scripts migrate:firestore plan --snapshot .data/migration/snapshot.json
   ```
   Read the `plan-*.md` file. Users are **BLOCKED** when:
   - they have no email;
   - they are not invited;
   - two Firebase accounts share an email;
   - they own several shared-backend businesses.

   Rows are marked **need review** when the same date, amount and description already exists. They are left out unless you re-plan with `--import-possible-duplicates`.

   The plan also applies these corrections:
   - Wrong stored tax years are corrected from the date.
   - Mileage claims are recalculated by the vehicle rules, not copied.
4. **Apply** (only after approval):
   ```bash
   LECOVA_MIGRATION_APPROVED=yes DATABASE_URL=… pnpm --filter @workspace/scripts migrate:firestore apply --snapshot .data/migration/snapshot.json --i-have-a-backup
   ```
   - It runs one database transaction per user.
   - It is safe to run again, because rows already imported are skipped.
   - It writes `rollback-<batch>.sql` and `result-<batch>.json`.
5. **Verify.** Pick two or three testers and check that their totals match on the phone (Firestore mode) and on the web.
6. **Switch the mobile app.** Build with `EXPO_PUBLIC_DATA_BACKEND=api` and `EXPO_PUBLIC_API_URL`. Records a tester adds in the old app *after* the export are not copied, so either freeze the old build or re-run export, plan and apply just before the switch. Re-running is safe.
7. **Rollback.**
   ```bash
   psql "$DATABASE_URL" -f .data/migration/rollback-<batch>.sql
   ```
   This removes exactly the rows that batch created. The Firestore data is still intact, so testers can go back to the Firestore build.

Tests: `pnpm --filter @workspace/scripts test` runs against a throwaway `lecova_migtest` database with synthetic users only.
