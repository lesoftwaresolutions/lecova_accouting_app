# LECOVA

LECOVA is a UK accounting product in development, with a public marketing website and an existing accounting web app for sole traders, freelancers and small businesses.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server test` — API integration tests (needs a PostgreSQL database named `lecova_test`)
- `pnpm --filter @workspace/scripts migrate:firestore plan` — dry-run of the Firestore migration (see `docs/MIGRATION_RUNBOOK.md`)
- Required env: `DATABASE_URL`; production also needs `FIREBASE_PROJECT_ID`, `STORAGE_ENCRYPTION_KEY`, `CORS_ORIGINS` (full list in `docs/ENVIRONMENT_VARIABLES.md`)
- Schema changes go through reviewed SQL migrations in `lib/db/migrations/` with a matching rollback file, not `push`, once real data exists

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/lecova-website` — public LECOVA marketing website and its product, pricing, download, contact and legal pages
- `artifacts/uk-sme-accounting` — accounting web app, dashboard, transactions, mileage and Self Assessment views
- `artifacts/api-server` — shared Express API
- `lib/db` — PostgreSQL/Drizzle schema and database access
- `lib/api-spec` and generated API client — API contract and frontend hooks

## Architecture decisions

- Keep the marketing website and accounting app as separate artifacts in this same Replit project; do not create another project for LECOVA.
- The existing accounting records remain in the built-in PostgreSQL database and are not changed by website or brand work.
- Existing seeded account values are illustrative demo data, not real customer financial records; keep that clear in the UI.
- The web app and the shared API use PostgreSQL/Drizzle with Firebase Auth for sign-in (invite-only beta, per-business isolation, enforced on the server). The mobile app defaults to its original Firestore storage; setting `EXPO_PUBLIC_DATA_BACKEND=api` switches it to the shared API. Do not switch beta testers until the Firestore migration (`docs/MIGRATION_RUNBOOK.md`) is approved and run.
- Status, tests and approvals: `docs/STAGE_REPORT_2026-12-21.md`. Environment variables (names only): `docs/ENVIRONMENT_VARIABLES.md`. Parity: `docs/FEATURE_PARITY.md`. Costs: `docs/COST_PLAN.md`.
- The product target is one shared backend and database with web/mobile parity. Treat consolidation and synchronization as roadmap work; preserve existing data and do not claim this target is implemented until it is shipped and tested.
- Do not migrate records or change database storage without an audited, non-destructive implementation plan.
- Before significant code or data changes, follow `docs/LECOVA_SAFE_DEVELOPMENT_GUIDELINES.md` for baseline audits, checkpoints, backups and rollback planning.
- Do not publish the product, activate paid services, or expose private beta links without the user's approval.

## Product

The target product scope and staged roadmap are documented in `docs/LECOVA_PRODUCT_SCOPE_AND_ROADMAP.md`. It covers sole traders, delivery workers, small businesses and limited companies in one platform. Keep current capabilities distinct from planned work in all product copy.

The current web accounting app includes dashboard, transaction, mileage, Self Assessment, settings and workspace-shell pages. The mobile app is a separate Firebase-backed implementation today; automatic web/mobile synchronization is a future roadmap goal, not a current capability.

## User preferences

- Product name: LECOVA. Tagline: “Clear accounts. Confident business.”
- Supporting line: “Smart accounting for the businesses that keep Britain moving.”
- Use deep emerald, navy, white/soft grey and muted green.
- Do not claim HMRC approval or MTD compliance, or imply that OCR, email delivery, public mobile downloads or contact-form submission are available when they are not.

## Gotchas

- This workspace contains more than one web artifact and one shared API; use each artifact's own preview route.
- The LECOVA beta is invite-only. Do not present the public site as an open signup or payment flow.
- The saved pre-brand source archive is `.backups/lecova-prebrand-2026-11-06.tar.gz`; it does not contain a database dump.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
- See `docs/LECOVA_PRODUCT_SCOPE_AND_ROADMAP.md` for target capabilities, current architecture gaps, implementation order and acceptance criteria
- See `docs/LECOVA_SAFE_DEVELOPMENT_GUIDELINES.md` before feature work or changes to authentication, storage, APIs or existing data
