# LECOVA backup and restore (free)

The Supabase free plan includes **no backups you can download or restore**. Before any real customer data is stored, the project owner makes regular backups as below. They use only the free Supabase CLI.

**A backup holds private financial data and sign-in records** (password hashes, emails).
- Keep it off GitHub and outside the Replit project folder.
- Encrypt it, for example `gpg -c backup.tar`, or a password-protected 7-Zip archive using AES-256.
- Keep it on a computer or drive only you can open, and delete old copies you no longer need.

Never test a restore with real data on a project other people use.

## What a backup contains

| Part | Command | Holds |
|---|---|---|
| Database rows | `supabase db dump --data-only` for the `auth`, `public` and `private` schemas | Accounts and sign-ins, businesses, records, invoices, mileage, platform earnings, documents' details, invites, administrators, audit log |
| Uploaded files | `supabase storage cp -r` | Receipts and statements in the private `documents` bucket |
| Structure | Not needed | The tables, rules and functions come from `supabase/migrations/` in git |

## Making a backup

You need the Supabase CLI, and the database password from the dashboard (Project Settings → Database). Never put the password in a file in this repository.

1. Once, link this folder to the LECOVA project:
   ```bash
   supabase link --project-ref xxxegluvvqtwkxgzbuvh
   ```
2. Database rows:
   ```bash
   supabase db dump --remote --data-only --use-copy -s auth,public,private -f lecova-data-$(date +%F).sql
   ```
3. Uploaded files:
   ```bash
   supabase storage cp -r ss:///documents ./lecova-files-$(date +%F) --remote --experimental
   ```
4. Put both into one archive, encrypt it, and delete the unencrypted copies.

Suggested routine for the beta:
- once a week;
- before applying any new migration to the hosted project;
- before anything that changes many records.

## Restoring

Restore into a **new, empty** Supabase project (free), never over the live one.

1. Create the project, then apply the structure from git:
   ```bash
   supabase link --project-ref <new project ref>
   supabase db push
   ```
2. Load the rows. Triggers are switched off while loading, so audit entries and profiles are not created twice:
   ```bash
   psql "<new project's connection string>" -v ON_ERROR_STOP=1 --single-transaction \
     -c "SET session_replication_role = replica" -f lecova-data-YYYY-MM-DD.sql
   ```
3. Put the files back at the same paths, which the document records point to:
   ```bash
   cd lecova-files-YYYY-MM-DD && find documents -type f | while read p; do
     supabase storage cp "$p" "ss:///$p" --remote --experimental; done
   ```
4. Redo the project settings that are not in the database:
   - sign-in settings: site address, return addresses, password length, email (SMTP), and the sign-up hook;
   - Edge Functions and their secrets (`ALLOWED_ORIGINS`);
   - the clean-up schedule.

   Then point the apps' public settings at the new project. These steps are listed in `docs/ENVIRONMENT_VARIABLES.md` and the stage 10 to 12 reports.
5. Check:
   - row counts for the main tables match the old project;
   - a dummy or test account can sign in;
   - a receipt opens.

## Tested

On 2026-12-27, with the local stack and dummy data only:
- The rows were dumped, the database was emptied (`supabase db reset --no-seed`) and the rows loaded back. Row counts for every table matched, and checksums for 6 tables were identical.
- The dummy user could sign in afterwards.
- A file was copied out of the bucket and back to the same path. Its checksum was unchanged.

**Not yet tested:**
- the same steps against the hosted project;
- a restore into a new hosted project.

Do both once, with dummy data, before the beta starts.

Restoring storage's own internal tables from a dump does not work, because they belong to the storage service. That is why files are copied through the Storage API instead.
