# LECOVA → Supabase, stage 1: database tables (local only)

Branch `lecova-supabase`. Everything here ran on a local Supabase copy with dummy data. The LECOVA Supabase project and LHR were not contacted.

## What was added

| File | Purpose |
|---|---|
| `supabase/config.jsonc` | Local Supabase settings. Project named `lecova-local`, and email confirmation turned on so sign-up verification is tested. |
| `supabase/migrations/20261221120000_core_schema.sql` | All 21 tables from the Replit schema, with the same names and column types. |
| `supabase/migrations/20261221120100_profiles_from_auth.sql` | Creates a profile automatically when a Supabase user is created, and copies email changes across. |
| `supabase/seed.sql` | Dummy data for local use only: two users (Alice, a delivery rider; Bob, a limited company), each with their own business, vehicle, transactions and invite. |
| `supabase/tests/database/01_schema.test.sql` | 39 automated database tests (pgTAP). |
| `supabase/tests/tools/compare-schema.sh` | Read-only column comparison against the Replit schema. |

Nothing outside `supabase/` and this document changed. The app still runs on Firebase and Replit PostgreSQL exactly as before.

## Deliberate differences from the Replit schema

1. **The profile is the Supabase user.** `profiles.id` equals the Supabase Auth user id, and the `firebase_uid` column is gone.
2. **The database enforces the allowed values.** There are 61 checks: kinds, statuses, roles, vehicle types, payment methods, tax-year format, amounts above zero, VAT not above the gross amount, and date order. They match the rules the app already validates in `lib/contracts`. Replit had no checks.
3. **Links can't cross businesses.** There are 46 foreign keys (Replit had 21). Every link between records (vehicle, contact, document, invoice, import row, platform statement, recurring item) includes the business, so one business's record can never point at another's.
4. **Payslips now store `business_id`**, so they can be protected like every other table.
5. **Nothing deletes in a chain.**
   - A business that has records can't be deleted.
   - A sign-in account can't be deleted while its profile exists.
   - An approved erasure process for GDPR requests will be designed separately.
6. **Row Level Security is on for every table, with no access rules yet**, so the public API returns nothing. Stage 2 adds the rules.

The column comparison shows exactly two differences, and every column type is the same:
- `profiles.firebase_uid` exists only in Replit;
- `payslips.business_id` exists only in Supabase.

## Test results

| Check | Result |
|---|---|
| Migrations and seed applied from empty | Pass, twice (`supabase start`, then `supabase db reset`) |
| Database tests | 39 / 39 pass, before and after the reset |
| Column comparison with Replit | 264 columns each; only the 2 intended differences; types identical |
| Supabase database function checker | No issues in LECOVA's schema. One issue in Supabase's own extensions schema, not LECOVA code |
| Dummy users Alice and Bob sign in | Pass |
| Through the public API, signed out or as Alice/Bob | Every table returns nothing; writes are refused (401 signed out, 403 signed in) |
| Sign-up email confirmation | Confirmation email caught in the local inbox; sign-in refused until the email is confirmed |

Fixed during testing:
- Three test labels used the wrong quote marks.
- The seed file's dummy accounts needed empty-text token columns so Supabase Auth could read them.

## Noted for later stages

- An unconfirmed sign-up still gets a profile. This is harmless, because it can't sign in, but stage 5's invite gate will decide who may sign up at all.
- `categories` is shared reference data (empty, as in Replit). Stage 2 makes it read-only for signed-in users.

## Rollback

Delete the `supabase/` folder and this document, or don't merge the branch. Locally, `supabase stop --no-backup` removes the dummy database.
