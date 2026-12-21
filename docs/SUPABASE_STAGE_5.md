# LECOVA Supabase — Stage 5 report: invite-only access, report functions and clean-up

Local only, on dummy data. Nothing was deployed, and the hosted LECOVA project and the LHR project were not touched. No paid services were added.

## What changed

### 1. Invite-only beta, enforced by the database (`20261221160000_invite_only_access.sql`)
- **Sign-up hook.** `public.hook_before_user_created` runs inside Supabase Auth before an account is created. Emails that are not invited, or whose invite was revoked, are refused with HTTP 403 and the message "LECOVA is in an invite-only beta and this email has not been invited yet." No account is created for them. Admin emails are always allowed. It is switched on in `supabase/config.jsonc` (`auth.hook.before_user_created`).
- **Access has to stay valid, not just exist at sign-up.** `private.has_access()` requires a confirmed email address and either an active invite or an admin email. Every RLS policy goes through `is_member`, `has_role` or `shares_business_with`, and those now include it. So revoking an invite cuts off a signed-in user's data straight away, even while their session token is still valid. Restoring the invite gives access back. No account or data is deleted in either case.
- **Write functions** return `403 not_invited` for users without access, and users without access cannot create a business.
- **Invites.** `accepted_at` is filled in when an invited person signs up. `public.my_access()` tells the app `{signedIn, emailConfirmed, hasAccess, isAdmin}`. Admins have `admin_list_invites`, `admin_invite(email, note)` (which also restores a revoked invite) and `admin_revoke_invite(id)`; all three are audited.
- **Admins** are listed in `private.admin_emails`. No signed-in user, admin or not, can read or change that table; it is set by SQL only (see "For your decision").
- `public.orphaned_document_uploads(older_than, limit)` lists files in the `documents` bucket that have no document record. It ignores anything less than 1 day old, returns at most 1000 names, and only the service role may run it.

### 2. The accounting engine is shared, not copied
- `artifacts/api-server/src/services/ledger-core.ts` and `assistant-core.ts` hold the calculations with no database code, behind a small `LedgerSource` interface. `ledger.ts` and `assistant.ts` connect them to the API server's database with the same function names as before, so no route changed behaviour.
- `services/legacy-reports.ts` builds the original `/dashboard` and `/self-assessment/:taxYear` response shapes; it was moved out of `routes/accounting.ts` unchanged.

### 3. Edge Functions (new `lib/edge-functions` package)
- **`reports`** (platform JWT check on). It works out the same figures as the API server, from the caller's Supabase data and as the caller, so RLS applies. It checks the token again in code, then checks confirmed email and invite access with `my_access`, then business membership: a business you don't belong to returns 404, as in the API. It validates input exactly as the API does and only reads, never writes.

  | Function path | API server equivalent |
  |---|---|
  | `GET /reports/dashboard` | `/dashboard/summary` |
  | `GET /reports/profit-and-loss?from&to\|taxYear` | `/reports/profit-and-loss` |
  | `GET /reports/cash-flow?from&to\|taxYear` | `/reports/cash-flow` |
  | `GET /reports/tax-summary?taxYear` | `/reports/tax-summary` |
  | `GET /reports/mileage-summary?taxYear` | `/mileage/summary` |
  | `GET /reports/legacy/dashboard` | `/dashboard` (original shape) |
  | `GET /reports/legacy/self-assessment/:taxYear` | `/self-assessment/:taxYear` |
  | `POST /reports/assistant {"question"}` | `/assistant/ask` |

  The `X-Business-Id` header picks the business, as with the API. It reads in pages of 1,000 rows, the most Supabase returns per request. Responses are sent `Cache-Control: private, no-store`, and internal errors are never echoed.
- **`cleanup-uploads`** (platform JWT check off, because it is called with the service-role key, which is compared in code in constant time). It removes abandoned uploads: files with no document record, older than 7 days by default and never less than 1 day. It has a `dryRun` option, and it logs counts only.
- **Build.** `pnpm --filter @workspace/edge-functions run build` bundles each function, with the shared engine, into `supabase/functions/<name>/bundle.js`; the bundles are gitignored. Each `index.ts` only imports its bundle, so the function runtime downloads nothing. `@supabase/supabase-js` 2.120.1 respects the repository's 1-day package-age rule.

### 4. Bug fixed in the shared engine (affects the current app too)
The mileage summary added miles as floating-point numbers, and listed vehicles in whatever order the database returned the rows. As a result:
- the total could differ by 0.1 mile depending on row order (10,785.0 vs 10,785.1 on the test data);
- the per-vehicle lines could come out in a different order. That ordering matters, because the 10,000-mile band at the higher rate is shared across cars and vans and is used up vehicle by vehicle.

Miles are now added in hundredths, and vehicles are listed by name, with journeys that have no vehicle last. A new test (`test/ledger-order.test.ts`) shuffles 400 journeys five ways and requires identical results.

## Tests and results

| Check | Result |
|---|---|
| Database tests (`supabase test db`, pgTAP) | **255 / 255 pass**: 01 schema 35, 02 RLS 50, 03 business rules 101, 04 storage 37, 05 access 32 (new) |
| API server tests (Vitest) | **59 / 59 pass** (57 existing and 2 new) |
| Type checks | API server, edge functions, web app, mobile app, website, scripts: all clean |
| Real Auth sign-up through `/auth/v1/signup` | Invited email: account created and confirmation email sent (Mailpit). Uninvited or revoked email: 403 with the invite message, no account created. `accepted_at` set on sign-up |
| Parity: Edge Function vs API server (`supabase/tests/functions/parity/run.sh`) | **42 / 42 responses identical** field by field, for two dummy businesses (a sole trader with 1,502 transactions, 700 journeys, 2 vehicles and 91 platform statements; a limited company with 302 transactions, a van and invoices), across 2025-26 and 2026-27, custom ranges, legacy shapes and 6 assistant questions. The 22-month range needs two pages of results. Before the mileage fix there were 6 differences, all in mileage |
| Security checks over HTTP (`supabase/tests/functions/security.mjs`) | **43 / 43 pass**, listed below |
| Performance | 30–85 ms of CPU per report on the largest dummy business (the hosted free plan allows 2 s); 0.2–0.7 s wall time, mostly database round-trips |
| Logs | No tokens, keys or personal data in the function logs |

The 43 security checks:
- **`reports` refuses bad callers.** It returns 401 for no token, a garbage token, a tampered token, the anon key or the service key used as a token.
- **Isolation between businesses.** Alice can read her own business. Alice asking for Bob's business gets 404, and so does Bob asking for Alice's tax summary or asking the assistant about her. A viewer can read the business they were added to, but not others.
- **Access changes.** With a revoked invite, the same still-valid token gets 403 `not_invited`, and restoring the invite gives 200. An unconfirmed email gets 403.
- **Input validation.** Each of these gets 400: a bad business id, tax year or date; a 'to' date before 'from'; bad JSON; a question that is too short. Too large a body gets 413, the wrong method 405, an unknown path 404.
- **Headers.** CORS preflight and response headers are correct, and responses carry `private, no-store`.
- **`cleanup-uploads` refuses bad callers.** It returns 401 for no token, the anon key, a user token or a wrong key, and 405 for GET. It refuses an age under 1 day and a limit over 1000.
- **`cleanup-uploads` removes only abandoned files.**
  - With a 30-day age, it found no files.
  - A dry run found exactly 1 abandoned file and removed nothing.
  - The real run removed only that file and kept the file that has a document record.
  - A second run found nothing.

## For your decision
1. **Admins.** Should admin emails be set by SQL only, run by you in the Supabase SQL editor at stage 10 (`insert into private.admin_emails (email) values ('…')`)? That is the safest option: no app screen can make someone an admin. Your email will not be added without your say-so.
2. **Assistant rate limit.** The API server allows 30 questions a minute per person. Edge Functions keep nothing between requests, so the function does not have that limit yet. The assistant is read-only and cheap (under 100 ms CPU), and Supabase's own platform limits apply. Should I add a database-backed limit in stage 7, or is that unnecessary for a small invite-only beta?
3. **Allowed websites (CORS).** Locally any website origin may call the functions; requests carry a token, never cookies. On the hosted project I'll set `ALLOWED_ORIGINS` to the Replit web address only.

## Not in this stage (planned)
- **Hosted setup (stage 10, with your approval):**
  - enabling the sign-up hook in the dashboard (Authentication → Hooks);
  - deploying the functions and setting `ALLOWED_ORIGINS`;
  - scheduling `cleanup-uploads` daily with the free `pg_cron` and `pg_net` extensions. The service-role key would be kept in Vault, never in code.
- **Stage 7:** CSV/XLSX exports and the legacy per-journey mileage list. They are still served by the API server for now.
- **Email:** unchanged. The local stack uses Mailpit. Supabase's built-in email is fine for testing but heavily rate-limited, so before inviting real users, a free SMTP option (Brevo, MailerSend or SMTP2GO) needs your choice. No account has been created anywhere.
- OCR (stage 6), then moving the web and mobile apps to Supabase (stages 7–8).

## Rollback
Local only. Run `git revert <this commit>` and then `supabase db reset`. Alternatively, delete:
- `20261221160000_invite_only_access.sql`;
- the `auth.hook` and `functions` blocks in `supabase/config.jsonc`;
- `supabase/functions/` and `lib/edge-functions/`.

The API server refactor can be reverted on its own: `ledger-core`, `assistant-core` and `legacy-reports` were extracted with the routes unchanged. The mileage fix is limited to `mileageSummaryFromLedger` and the assistant's mile count. Nothing hosted exists, and no real data was used.
