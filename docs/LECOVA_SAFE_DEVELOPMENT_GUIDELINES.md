# LECOVA Safe Development Guidelines

Apply these guidelines when auditing, upgrading or extending the existing LECOVA project. Improve the existing system; do not rebuild it.

## Baseline before code changes

Before changing application code, inspect the existing product documentation and the relevant frontend, API, backend, database schema, authentication and mobile implementation. Identify:

- Existing working features, bugs and incomplete functionality
- Users, tables, relationships and stored financial records relevant to the change
- Whether the web and mobile apps use separate data stores
- Dependencies, environment-variable names and external integrations

Write a concise baseline audit for significant feature work. Never include API keys, passwords, tokens or other secret values in the audit.

## Protect the application and its data

- Preserve existing files, pages, authentication, functionality, accounts and financial records.
- Do not rebuild the application or reset, delete or replace its database.
- Do not change authentication or introduce breaking changes without a reviewed migration strategy.
- Before significant modifications, create and verify a recoverable Replit checkpoint for the code, and a database and file backup as in `docs/BACKUP_AND_RESTORE.md` for the Supabase data.
- Plan validation and rollback before any data migration or destructive change. If a safe recovery point cannot be created, stop before that operation and explain the limitation.
- Keep credentials out of source code, frontend bundles, logs and documentation.

## Shared-platform migration

Done in stages 0–11: web and mobile now share one Supabase backend (see `docs/FEATURE_PARITY.md`). The same rules apply to any future move of data between stores:
- inventory both sides;
- map duplicate or conflicting records;
- prepare backups (`docs/BACKUP_AND_RESTORE.md`), validation and rollback;
- get approval before moving anything.

Do not claim synchronisation until cross-platform writes and reads have been tested.

## Financial-record safeguards

- Invoice copies must create new drafts with unique invoice numbers and must not modify the source invoice.
- OCR and assisted extraction must show extracted values for review and correction before saving; keep the source document attached.
- Imported bank or platform transactions require review, duplicate detection and appropriate classification. Do not automatically classify all deposits as business income or all withdrawals as allowable expenses.
- Keep delivery-platform gross earnings, commissions, adjustments, tips and actual payouts distinct to prevent double counting.
- AI answers must use only the authenticated user's permitted records, avoid invented figures and remain read-only unless the user explicitly confirms a change.
- Research current, tax-year-specific HMRC rules before implementing calculations. Keep estimates distinct from taxable profit and actual liability, and make no unverified HMRC, MTD or filing claims.

## Stage completion

Implement and test roadmap stages in order rather than starting every module at once. After each stage, document what was completed, the tests run, known limitations and outstanding work. Keep shipped capabilities distinct from planned features in the app and product copy.
