# LECOVA Supabase — Stage 9 report: Firebase beta-user check and migration plan

> **Decision (owner, after stage 9):** all data in Firebase is fake test data and is **not needed**. Nothing will be migrated from Firebase. Supabase starts empty apart from dummy data, and real beta users will be invited fresh. Firebase is removed from the code in stage 11. The Firebase project itself is left as it is: deleting it is the owner's choice, and it is never done by Claude. The migration and count tools below are therefore not needed; they can be removed in stage 11's clean-up.

Stage 9 is read-only. No Firebase data was read, nothing in Firebase or in any Supabase project was changed, and no user was moved, invited or emailed. The migration tool built here was tested on the **local** Supabase stack with **synthetic** data only.

## 1. What could be checked, and what needs you

This session still has **no access to your Firebase project** (`lecova-107a2`):
- The Firebase tools here report no signed-in account.
- The baseline audit recorded that the service account supplied earlier was refused even count-only Firestore requests (HTTP 403). It lacks the read-only *Cloud Datastore Viewer* role.

So the actual numbers must come from you. Section 4 gives two ways, both read-only. Everything that can be known without your data is below.

## 2. What Firebase holds (from the code and `firestore.rules`)

| Where | What | Used by |
|---|---|---|
| **Firebase Authentication** | Email + password accounts | Sign-in for the phone app. In the app as received (checked against the original ZIP), only the phone app used Firebase. The web app's Firebase sign-in was added during this project and never deployed, so any real accounts come from the phone app. |
| `users/{uid}` | `email`, `businessName`, `createdAt`, `updatedAt` | Phone app profile |
| `users/{uid}/transactions/{id}` | `date`, `kind` (income/expense), `description`, `category`, `amountPence`, `allowable`, `source`, `taxYear`, `createdAt` | Phone app records |
| `users/{uid}/mileage/{id}` | `date`, `purpose`, `miles`, `amountPence`, `taxYear`, `createdAt` | Phone app journeys |

- The repository's rules allow each account to read and write **only its own** documents. Whether the deployed rules match the repository is unconfirmed: that check needs *Firebase Rules Viewer*.
- There are **no files** in Firebase Storage. Receipt scanning has only ever gone through the API server, and the phone app's Firestore mode never stored receipts.
- **Replit PostgreSQL:** the baseline audit found the original project had **no production database**, and the web app had no sign-in then. So real beta data can only be in Firebase: Auth accounts, plus Firestore records from the phone app.

## 3. What happens next depends on the numbers

| What you find | What it means | Plan |
|---|---|---|
| **No Auth accounts and no Firestore data** | Nobody to move | Nothing to migrate. Firebase code is removed in stage 11. The Firebase project itself is yours to keep or delete; I will not delete it. |
| **Auth accounts, but no Firestore documents** | People signed up but never saved anything on the phone | No data to move. In stage 12 each email is added to the Supabase invite list, and people create a Supabase account (or get a set-password link). |
| **Firestore documents exist** | Real beta records | Stage 12 migration with the tool below: read-only export → dry-run plan you review → fresh backup → apply → each person sets a password from an emailed link. Firebase stays untouched, as a fallback, until you're satisfied. |

## 4. How to get the numbers (pick one; both are read-only)

**Option A: you look in the Firebase console (about 2 minutes, nothing shared with me).** Recommended.
1. Open console.firebase.google.com → project **lecova-107a2**.
2. **Authentication → Users:** note the number of accounts. Emails are not needed, just the count, and whether any look like real people rather than your own tests.
3. **Firestore Database → Data:** is there a `users` collection? If so, roughly how many documents? Open one or two and check whether they have `transactions` or `mileage` subcollections.
4. Optional, **Firestore → Rules:** does the published text match `artifacts/lecova-mobile/firestore.rules`?

**Option B: I count, without reading any record.**
- Grant an account the read-only **Cloud Datastore Viewer** role on `lecova-107a2`.
- Save a short-lived access token for it in this environment's secure credential form. Never paste it into the chat.
- I then run `pnpm --filter @workspace/scripts firestore:counts`. It sends Firestore **COUNT** queries only and returns three numbers: profiles, transactions and journeys. No email, amount or description is downloaded.
- The Auth account count still comes from the console (step 2 above), because that role cannot see accounts.
- The command's request format is tested against a simulated Firestore only. It has not yet run against the real project.

## 5. How beta users would move to Supabase (prepared, not run)

### Passwords: recommendation
Each person **chooses a new password from a reset link** sent to their email. Their old Firebase password is not copied.
- **Why:** Supabase *can* import Firebase password hashes, but only with your Firebase project's **secret password-hash key** and an extra middleware server ([Supabase: migrate from Firebase Auth](https://supabase.com/docs/guides/platform/migrating-to-supabase/firebase-auth); [Supabase KB](https://supabase.com/kb/guides/migrate-from-firebase-auth/)). Handling that key is a security risk and adds a server. A small invite-only beta doesn't need it.
- **Safety:** each migrated account is created with its email confirmed and no password given. Supabase then sets a random one that nobody knows. **Nobody can sign in until the owner of that mailbox follows the reset link.**
- **Needs an email provider** (a stage 12 decision; free options were listed earlier). Supabase's built-in email only reaches your own team, about 2 an hour.

### The migration tool (`scripts/src/firestore-to-supabase.ts`)
| Step | What it does | Writes? |
|---|---|---|
| `export` | Downloads users, transactions and journeys from Firestore into a private local file (`.data/`, git-ignored, mode 600) | No (Firestore GET requests only) |
| `plan` | Dry run against Supabase, inside a **read-only** database transaction. Per person: invite create/reuse, account create/reuse, business create/reuse, and each record imported, skipped as invalid, flagged as a possible duplicate, or already copied. Writes a plan file and a summary containing **emails and counts only**, never amounts or descriptions. | No |
| `apply` | Only with `LECOVA_MIGRATION_APPROVED=yes`, `--i-have-a-backup` and `--project-ref <ref>`. The project ref must match **both** the API address and the database address, so no other project (such as LHR) can be written by mistake. Per person: invite → account → business, membership, records and audit entry in **one transaction**. Each record keeps `client_ref = firestore:<id>`, so a re-run never copies twice. Writes a rollback file. | Yes, after approval |
| `rollback` | Removes exactly what one run created, person by person. It **refuses for anyone who has added anything since**, and their data is left untouched. A business that existed before gets one audit entry saying the imported records were removed. | Yes, after approval |

**Conversion rules** (shared with the earlier PostgreSQL tool, so both behave identically):
- Pence become pounds.
- The tax year is recalculated from the date.
- Income is never "allowable".
- Invalid dates, non-positive amounts and empty descriptions are skipped and listed in the plan.
- Same date, amount and description is flagged as a possible duplicate and not imported unless you approve.
- Journeys are imported without a vehicle, because Firestore has none, and the claim is recalculated by the tax rules.

**Decisions for you at stage 12:**
- **Business type:** Firestore has none, so migrated businesses are created as **sole trader**, which each person can change in Settings.
- **Possible duplicates:** imported or not.
- **Where the export runs:** the export file holds real financial data. It can run on your own computer, or in a session like this one with your explicit authorisation, with the file deleted afterwards.

## 6. Tests (local Supabase, synthetic data only)

| Suite | Result | Covered |
|---|---|---|
| Firestore → Supabase migration | **9/9**, run twice in a row | See the list below. |
| Command-line run | OK | Plan → apply → rollback on a synthetic snapshot. Refusals for: no approval, no backup confirmation, and a hosted address that isn't the named project. Plan, summary and rollback files are mode 600. |
| Count-only inventory | 2/2 | Only COUNT aggregation queries are sent (no document reads, no writes), subcollections are counted across all users, and a missing role gives a clear message. Tested against a simulated Firestore. |
| Earlier Firestore → PostgreSQL tool | 2/2 | Still passes after its record checks were moved into a shared function. |
| Type check (whole repo) | clean | |

The migration test covered:
- **The plan writes nothing.** It caught a missing email, a duplicate email and a revoked invite.
- **Apply:** creates the invite, the account (confirmed, no known password), a sole-trader business with the owner, and the records. Tax years are recalculated, income is not allowable, invalid and too-long ids are skipped, possible duplicates are held back, and blocked people get nothing.
- **Password sign-in is impossible** until a reset link is used. After choosing a password, the person sees exactly their migrated records, through row-level security.
- **An existing account (Alice)** keeps her password and data, and gets her records added to her business.
- **A second run copies nothing.**
- **Rollback** refuses a person who added data since and leaves them untouched. It then removes exactly what the run created, and the database returns to its exact starting counts in every table, audit log included.

**Bugs found while testing:**
- **Supabase requires references of 8–80 characters.** The old `fs:<id>` format could break the minimum, so the tool now uses `firestore:<id>`, and an over-long id is skipped and listed rather than failing.
- **A rollback was blocked** by the audit trigger logging deletes against a business being removed. Undo now pauses the row triggers for that transaction only (Supabase's documented restore method). Before deleting anything, it checks every table that references the business or account.
- **A failed run** (records not written) leaves only the invite and account behind, and the rollback file removes those too.

## 7. Environment variables (names only, operator machine only, never in an app)
- `FIREBASE_PROJECT_ID`, `FIRESTORE_ACCESS_TOKEN`: export and counts. Short-lived, read-only.
- `SUPABASE_DB_URL`: plan, apply and rollback. The database connection string; secret.
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`: apply and rollback, to create or remove accounts. **The service-role key is secret and must never be in the web or phone app, GitHub or chat.**
- `LECOVA_MIGRATION_APPROVED=yes`: set only for the approved run.

## 8. Files
- **New:**
  - `scripts/src/firestore-to-supabase.ts`
  - `scripts/src/firestore-counts.ts`
  - `scripts/test/firestore-to-supabase.test.ts`
  - `scripts/test/firestore-counts.test.ts`
  - this document
- **Changed:**
  - `scripts/src/firestore-migration.ts`: record checks moved into the shared, exported `planRecords`; reusable helpers exported; behaviour unchanged.
  - `scripts/package.json`: `migrate:supabase`, `firestore:counts`, `test:supabase`, `test:counts`. `test` now runs only the PostgreSQL tool's test, as the two need different databases.
  - `docs/MIGRATION_RUNBOOK.md`: points to the Supabase route.
- **No database migration, and no app code changes.**

## 9. Rollback
- Nothing to undo anywhere: no data was read, moved or changed, and no project was touched.
- To remove the tools: `git revert <stage-9 commit>`.
