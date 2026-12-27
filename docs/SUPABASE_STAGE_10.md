# LECOVA Supabase — Stage 10 report: the hosted LECOVA project, dummy data only

Stage 10 set up your hosted Supabase project and tested it with dummy data only.
- **No real people, real data, payments, deploys or invitations were involved.**
- The LHR project was never listed, read or touched. Every request named the LECOVA project by its ID.
- The live apps were not changed: the Replit site and the phone beta still use Firebase.

## 1. The project
- **Project:** `lecova_accounts_app`, ID `xxxegluvvqtwkxgzbuvh`, EU (Ireland), Postgres 17, free plan.
- **Created:** 21 December 2026.
- **Starting state:** completely empty, with no tables, migrations, functions, files or users. So there was nothing to back up or overwrite.

## 2. What was set up

| Part | What | How it was checked |
|---|---|---|
| **Database** | All 8 migrations, unchanged and in order, each in one transaction, plus 1 new migration (below). They're recorded in Supabase's migration history under the same names and versions as in `supabase/migrations/`. | A read-only fingerprint of 716 objects (tables, columns, constraints, indexes, policies, function code and privileges, triggers, grants, bucket) is **identical to the local stack**. The only extra object is Supabase's own `rls_auto_enable` helper. |
| **Security** | Row-level security on all 21 app tables; 50 access policies; a private `documents` bucket with a 15 MB limit. | Supabase's security advisor raised no new issues (section 4). |
| **Invite-only sign-up** | The sign-up hook (`hook_before_user_created`) is switched on. | A sign-up from an address that wasn't invited is refused with LECOVA's message, and no account is created. |
| **Edge Functions** | `documents-intake`, `reports`, `exports`, `cleanup-uploads`, built from the committed source. The first three need a signed-in user; `cleanup-uploads` accepts only the project's secret key. | Tests below. |
| **Dummy data** | The local seed: Alice and Bob, each with their own dummy business, 4 transactions, 1 journey and 2 vehicles. | Both can sign in. Their password is **random** and different from the local one, because this project is reachable from the internet. It's kept only in the session's private scratch file, never in the repository or chat. |

**Left as they were, for launch (stage 12):**
- **Website address and reset-link redirects** (still `localhost`).
- **`ALLOWED_ORIGINS` for the functions.** Not set, so any website may call them, but every call still needs a signed-in user's token.
- **Email.** It still uses Supabase's built-in email (about 2 messages an hour, only to your team), and the SMTP choice is still open.
- **No admin email was added.** Adding yours needs your say-so.

## 3. Problems found on the hosted project, and fixed

1. **Server-side jobs had no access.** New Supabase projects no longer give the server-side role (`service_role`) access to an app's tables and functions; the local stack still does. Without that access, the nightly `cleanup-uploads` job would have failed. The new migration `20261227120000_service_role_grants.sql` restores exactly the local behaviour.
   - It changes nothing for signed-in users or visitors.
   - It changes nothing on the local stack: the fingerprint is unchanged.
2. **The clean-up job must use the new secret key.** On the hosted project the functions hold the newer `sb_secret_…` key, not the older JWT `service_role` key. A scheduled job must send that key alone in the `Authorization` header. Sending the public key alongside makes Supabase's gateway refuse the call as "conflicting keys". This is documented in `docs/ENVIRONMENT_VARIABLES.md`, and the test now calls the job that way.
3. **The phone app's statement review lagged on a slow connection.** Every tap on Import/Skip reloaded every open screen before showing the choice.
   - **On the hosted project:** 30 taps made 272 requests, and the buttons and the "Import N lines" count took **25 seconds** to catch up. The import itself was always correct.
   - **Fix (`artifacts/lecova-mobile/app/import.tsx`):** each choice now shows at once and is saved in the background. Saves for the same line run in order; different lines save in parallel. The Import button shows "Importing…" and waits until every choice is on the server. A failed save is reported, and the screen shows what was actually saved.
   - **Result:** the count is right immediately, and 30 taps make 93 requests. All 30 choices were confirmed on the server.
   - **The web app was not affected:** it already saved choices together.
4. **Test fixes, not app fixes.**
   - Two security checks only passed when earlier tests had left current-year records. They now read the dummy seed's 2025-26 figures.
   - Supabase's firewall blocks a request containing `../../etc/passwd` before LECOVA sees it. That's an extra layer of protection; the test accepts it and adds a second bad key that reaches LECOVA's own check.
   - The phone journey test now waits for the app's "transactions added" message instead of a fixed 3 seconds.
   - The phone helper test now always uses a session too big for one storage entry.

## 4. Supabase's own checks

**Security advisor.** Nothing new:
- **26 warnings: signed-in users can run privileged functions.** That's by design: these functions are how the app writes data, and each one checks the person's role inside. The 332 database tests cover them.
- **"Invite list has no policy".** Intentional: it can only be reached through the admin functions.
- **`rls_auto_enable` is callable.** This is Supabase's own helper, and I've left it alone.
- **Leaked-password protection is off.** It needs the paid Pro plan, so it stays off under the £0 budget.

**Performance advisor.** Informational only:
- **28 foreign keys without an index of their own.** Not needed at beta size; revisit when there are real users.
- **9 indexes not used yet.** Expected, since there's no traffic.

**Function logs.** 288 function calls during testing, with **no server errors** and no CPU or memory limit messages. Every 4xx answer was a test's deliberate refusal.

## 5. Tests

All hosted runs used the dummy accounts only. After each run, `supabase/tests/tools/hosted-test-cleanup.sh` returned the project to its exact seed state:
- users 2, invites 2, businesses 2, members 2;
- transactions 4, documents 0, files 0, audit entries 15;
- invoice numbering back to 1.

| Suite | Hosted project | Local stack |
|---|---|---|
| Schema fingerprint (716 objects) | identical | — |
| Function security (`security.mjs`) | **44/44** | 44/44 |
| Receipt intake (`intake.mts`) | **38/38** | 38/38 |
| Phone app journey (`e2e-supabase.cjs`, Pixel 7 size) | **27/27, twice** | 27/27 |
| Web app pages | **14/14**, no failed requests | (stage 7: 14/14) |
| Web app actions (transactions, journeys, invoices with PDF, payments, exports, receipt read on the device, statement import, assistant, sign-out) | **17/17** | (stage 7: 17/17) |
| Phone storage helpers (`native-helpers.test.mts`) | **10/10** | 10/10 |
| Database tests (pgTAP) | — | 332/332 |
| Type check, whole repo | — | clean |

What the hosted runs covered:
- **Function security:** the user's token is required on every function, Alice and Bob can't see each other's business, a revoked invite or unconfirmed email loses access, and the clean-up job accepts only the project's secret key.
- **Receipt intake:** size limits, type checks, disguised files, the duplicate check, and Bob unable to check, claim or save a reading on Alice's upload.
- **Phone journey:** a wrong password, an uninvited sign-up, the session kept after a reload, then a transaction, a vehicle, a journey, an invoice, a platform statement, a receipt read on the phone, a 30-line statement import, the assistant and sign-out, with nothing left in the browser. Finally Bob sees none of Alice's records.

**Speed, measured from this cloud machine:**

| Request | Time |
|---|---|
| Function cold start | about 0.35 s |
| Profit and loss | 0.6–0.7 s |
| Excel export (the 3.5 MB function) | 0.8–0.9 s |
| Dashboard | 1.5–1.9 s (it gathers the most figures) |

**Sign-in session size:** a real hosted session is 1,930 bytes. That's why the phone app splits it across secure-storage entries (SecureStore keeps about 2 KB per entry), and the split session round-trips correctly.

**App builds:** each test build contains only the publishable key, and neither secret key.

## 6. Not done in this stage
- **Expo Go on a real phone.** It needs your phone and the code on a computer you can run it from. This repository is still only in this cloud session (it has never been pushed anywhere). You choose how to get it to you: a private GitHub repository, or a download.
- **Scheduling the daily `cleanup-uploads` job** (free `pg_cron` + `pg_net`). It would store the secret key in Supabase Vault. That's a small change on the hosted project; I can do it with your approval.
- **Launch settings** (section 2) and **removing Firebase, Replit Postgres and Express** (stage 11).

## 7. Files
- **New:**
  - `supabase/migrations/20261227120000_service_role_grants.sql`
  - `supabase/snippets/schema-fingerprint.sql`
  - `supabase/tests/tools/hosted-sql.py`
  - `supabase/tests/tools/hosted-test-cleanup.sh`
  - this report
- **Changed:**
  - `artifacts/lecova-mobile/app/import.tsx`: the review fix.
  - `supabase/tests/functions/security.mjs`, `supabase/tests/functions/intake.mts`, `artifacts/lecova-mobile/test/e2e-supabase.cjs`, `artifacts/lecova-mobile/test/native-helpers.test.mts`: local by default; hosted runs set the address, password and database command; plus the fixes in section 3.
  - `docs/ENVIRONMENT_VARIABLES.md`.

## 8. Rollback
- **Hosted project:** it held nothing before this stage. To undo everything, delete the project's tables, bucket and functions, or simply delete and recreate the empty project from the Supabase dashboard. That's your decision; I won't delete it. To undo only the new migration, run the `revoke` statements at the top of `20261227120000_service_role_grants.sql`.
- **Code:** `git revert <stage-10 commit>`. The phone review screen goes back to saving with a reload on every tap.
- **Access given to this session:**
  - Remove the Supabase access token from the environment's settings, and revoke it in Supabase (Account → Access Tokens).
  - The two allowed addresses (`xxxegluvvqtwkxgzbuvh.supabase.co`, `api.supabase.com`) can be removed from the environment's network settings.
