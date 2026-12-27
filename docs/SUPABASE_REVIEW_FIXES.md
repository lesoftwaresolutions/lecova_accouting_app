# PR #1 review fixes (2026-12-27)

These are the fixes for the code and documentation findings of the review of PR #1. Everything was done locally with dummy data. The hosted project was not changed, and nothing was deployed.

## What changed

| Finding | Fix |
|---|---|
| A document's status and kind could be changed directly through the API | New migration `supabase/migrations/20261227130000_review_fixes.sql`. Signed-in users can only discard a document that isn't confirmed, or mark it confirmed when a record really uses it. The kind can't be changed after the file check. The apps' own actions (confirm, attach, discard, platform statements, imports, reading results) work as before. |
| A user whose invite was revoked could still edit their profile and Self Assessment summaries | Same migration: those rules now also require beta access. Reading one's own profile is still allowed, so the app can explain what happened. |
| Password length: the website asked for 8, everything else allowed 6 | The phone app asks for 8 when creating an account; sign-in still accepts older, shorter passwords. The local config is now 8. The hosted setting is changed in stage 12. |
| `.env` files weren't ignored at the repository root | `.gitignore` now ignores `.env`, `.env.*` (except `.env.example`), `*.pem` and `*.key`. |
| No backup instructions | New `docs/BACKUP_AND_RESTORE.md`, tested locally. |
| Outdated documents | Rewritten or corrected: `MIGRATION_RUNBOOK.md` (now clearly a historical record, without the contradicting line), `COST_PLAN.md`, `FEATURE_PARITY.md`, `LECOVA_PRODUCT_SCOPE_AND_ROADMAP.md` and `LECOVA_SAFE_DEVELOPMENT_GUIDELINES.md`. |
| Deploy steps didn't mention building the function bundles | `docs/ENVIRONMENT_VARIABLES.md` now has an "Applying changes to the hosted project" section. |

The migration changes access rules only: no table, column or row. Its rollback is `supabase/snippets/rollback-20261227130000_review_fixes.sql`.

## Tests (local, dummy data)

| Test | Result |
|---|---|
| Database tests (pgTAP) | **348/348** (332 earlier + 16 new in `08_review_fixes.test.sql`) |
| Function security | 44/44 |
| Receipt intake | 38/38 |
| Reports vs recorded answers | 42/42 |
| Data layer vs recorded answers | 130/130 |
| Phone journey (web export at phone size) | 27/27 |
| Type check | clean |
| Rollback | Undoes the rules exactly; applying the migration again gives the fixed rules again |
| Backup and restore | Row counts identical; 6 table checksums identical; dummy sign-in works; file checksum unchanged |

For the phone journey test, the web export must be built with `EXPO_PUBLIC_DOCUMENT_READER_URL` pointing at the served `ocr/engine.html`, and the reader files copied into the export's `ocr/` folder. Without them, the receipt-reading step fails.

## Still to do (stage 12, each with approval)

Apply this migration to the hosted project (with a backup first). Then:
- site address, return addresses and password length 8 on the hosted project;
- free SMTP;
- `ALLOWED_ORIGINS`;
- the admin email;
- removing the dummy accounts;
- scheduling the clean-up job;
- a test backup and restore of the hosted project;
- a test on a real phone.

The accountant check of the tax rules is also still needed.

## Rollback

- Before the hosted project gets this migration: revert this commit.
- After: run the rollback snippet in the SQL editor, then revert the commit.
