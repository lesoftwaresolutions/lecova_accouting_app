# LECOVA Supabase — Stage 2 report: who can see and change what (Row Level Security)

Date: 2026-12-21 · Branch: `lecova-supabase` · Scope: **local Supabase only, dummy data only**.
The hosted LECOVA Supabase project was not touched. LHR was not touched.

## What changed
- New migration `supabase/migrations/20261221130000_row_level_security.sql`:
  - Membership checks live in a `private` schema that the API does not expose (`is_member`, `has_role`, `shares_business_with`).
  - All default table access was removed, then granted back table by table. The anonymous role gets nothing.
  - **Read:** members of a business read that business's rows. Profiles are visible to yourself and to people you share a business with. Categories are readable by any signed-in user.
  - **Write:** owners and editors can add and edit records; viewers are read-only. Business settings can only be changed by the owner.
  - **Fields that can never be changed through the API:** `id`, `business_id`, `created_by`/`uploaded_by`, `created_at`, `client_ref`, `batch_id`, the stored-file fields of documents, the invoice counter, `owner_id`, `is_demo`, and the profile email (which changes through Supabase Auth only).
  - **No direct deletes anywhere.** Financial records are soft-deleted (`deleted_at`).
  - **Not writable directly:** invoices, businesses, memberships, import batches, the audit log and beta invites. They will be written by checked database functions in stage 3. Beta invites are not readable at all.
  - Records cannot be created in someone else's name.
- `supabase/tests/database/01_schema.test.sql`: the stage-1 "no access yet" checks were removed (35 tests).
- New `supabase/tests/database/02_rls.test.sql`: 50 tests using six dummy identities: Alice (owner A), Bob (owner B), Carol (viewer A), Dave (editor A), Eve (in no business), and signed-out.

## Tests and results
- `supabase db reset` (from empty) then `supabase test db`: **85/85 pass** (35 schema + 50 access).
- REST checks through the real API with dummy sign-ins:

| Check | Result |
|---|---|
| Alice lists transactions / businesses | 200, 2 rows / 1 row (hers only) |
| Bob lists transactions | 200, 2 rows (his only) |
| Alice filters for Bob's business | 200, 0 rows |
| Signed out reads transactions | 401, permission denied |
| Alice reads beta_invites | 403 |
| Alice inserts into Bob's business | 403 |
| Alice updates Bob's rows | 0 rows changed; Bob's data intact |
| Alice deletes her own transaction | 403 (soft delete only) |
| Alice edits the invoice counter | 403 |
| Membership helper via `/rpc` | 404 (not exposed) |

## Remaining problems / notes
- Invoices, new businesses, team members, import commits and the audit trail can't be written at all yet. That is by design, until the stage 3 functions exist. The app is not wired to Supabase yet, so nothing that works today is affected.
- Categories are read-only and the seed contains none. Stage 3 will add the default list.
- GDPR erasure still needs a deliberate process, because there are no cascading deletes.
- An unconfirmed sign-up still gets a profile row. Invite-only signup is handled in stage 5.

## Rollback
Local only. Run `git revert <this commit>`, or delete the migration file and run `supabase db reset`. No hosted data exists.
