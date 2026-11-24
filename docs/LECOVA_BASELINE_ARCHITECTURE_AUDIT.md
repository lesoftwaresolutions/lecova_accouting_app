# LECOVA Baseline Architecture Audit

**Audit date:** 20 November 2026  
**Scope:** Source-level review of the accounting web app, mobile app, API, database schema and current development database. No code, records, Firebase configuration or production data were changed.

## Current implementation

### Web accounting app

- The React web app provides dashboard, income/expense transaction, mileage, Self Assessment and settings screens.
- The dashboard, transaction, mileage and Self Assessment screens use the generated API client.
- The web app has no sign-in flow or account-level access control in its current source.
- Invoices, VAT and payroll are represented by workspace placeholder pages, not complete workflows.

### Mobile app

- The Expo app provides Firebase email/password sign-up and sign-in, account settings, transactions, mileage and a Self Assessment summary.
- It writes directly to Firestore under `users/{uid}`. Local Firestore rules restrict access to the matching Firebase user ID and validate record fields.
- The app permits self-service account creation; an invite-only description is not enforced by an invitation check in the app.
- The local rules file does not prove which rules are currently deployed in the Firebase project. Receipt storage, OCR, invoice workflows and live web/mobile synchronization are not implemented.

### API and PostgreSQL

- The Express API exposes health, dashboard, transaction, mileage and Self Assessment endpoints. It has no invoice, VAT or payroll endpoints.
- The API selects the first business in PostgreSQL, creates illustrative demo rows if none exist, and uses that same business for all requests.
- The accounting API has no authentication or per-user/business authorization middleware. Its transaction and mileage POST endpoints write to that shared business.
- The PostgreSQL schema includes profiles, businesses, clients, invoices, accounting transactions, mileage, VAT, payroll, Self Assessment summaries and categories. The current accounting API uses only businesses, transactions and mileage.
- `businesses.owner_id` is optional. Although a profiles table exists, the current API does not connect requests to a profile or business owner.
- The web app and mobile app use different identifiers and amount conventions: PostgreSQL amounts are decimal pounds, while mobile amounts are integer pence. Their transaction and mileage record shapes also differ.

## Development database inventory

The development PostgreSQL database currently contains:

| Table | Rows |
| --- | ---: |
| businesses | 1 |
| accounting_transactions | 4 |
| mileage_logs | 1 |
| profiles, clients, invoices, VAT, payroll, Self Assessment summaries and categories | 0 each |

Only aggregate row counts were queried; no record contents were read. Project documentation identifies the existing web values as illustrative demo data. This inventory is for the development database only and says nothing about production or Firestore. Firestore account and record counts, record contents, and deployed security rules were not accessible through this audit.

## Firebase inventory status

The user-approved target is PostgreSQL for shared accounting records, with Firebase Authentication retained for sign-in. The user also chose to migrate existing Firebase records after the inventory and migration plan are reviewed.

The supplied service-account credential is valid and can obtain a Google access token for the `lecova-107a2` project. Count-only Firestore requests and the read-only Firebase Rules release lookup were rejected with HTTP 403. No Firestore document values were returned, and no writes or deletes were attempted. The deployed rules therefore could not be compared with the repository's `firestore.rules`.

The service account needs read-only project access for Firestore data (`Cloud Datastore Viewer`, `roles/datastore.viewer`) and deployed security rules (`Firebase Rules Viewer`, `roles/firebaserules.viewer`). See Google's [Firestore IAM roles](https://docs.cloud.google.com/iam/docs/roles-permissions/firestore) and [Firebase Rules IAM roles](https://docs.cloud.google.com/iam/docs/roles-permissions/firebaserules). After those permissions are granted, repeat the aggregate-only inventory before drafting the migration mapping. Do not begin importing records until the target environment, reconciliation checks and rollback plan are agreed.

## Verification results

- TypeScript checks passed for the mobile app, accounting web app, public website and shared libraries.
- The API typecheck and bundle build failed because `drizzle-orm` and `drizzle-zod` could not be resolved from the current installed workspace dependencies. This is an environment/dependency blocker that must be repaired before relying on the API or testing a conversion.
- No migration, Firebase document read, or destructive operation was performed. The earlier production database query found that this project has no production database.

## Conversion blockers and risks

1. **Account isolation is the first blocker.** The API currently has no authenticated identity and routes every caller to one shared business. Do not connect private mobile accounts to this API until the server can verify identity and enforce ownership on every read and write.
2. **The web experience also needs an account model.** It currently has no sign-in path, and the database does not enforce the API's intended owner-to-business relationship.
3. **Firebase data is not inventoried.** The number of Firestore users and records, and whether deployed rules match the repository rules, must be established before deciding whether there is data to migrate.
4. **The data models need an explicit mapping.** Currency units, record IDs, mileage fields, profiles, business ownership and tax-year handling must be reconciled and validated before any import.
5. **The API must build and run cleanly.** Repair the missing dependency installation and verify the health and accounting endpoints before beginning shared-backend work.
6. **Several target workflows are not present yet.** Invoice, VAT, payroll, document capture, exports and other roadmap features should not be treated as working simply because tables or navigation placeholders exist.

## Recommended sequence

1. Repair and verify the API build and runtime without changing stored records.
2. Decide the identity and access model for both web and mobile, then implement and test server-side business ownership checks before connecting mobile to the API.
3. Complete the aggregate-only Firestore inventory and confirm the deployed rules using an authorized Firebase-side inspection. The current service-account credential needs the read-only roles listed above. Keep Firebase as the current source until that inventory and a migration plan are reviewed.
4. Use PostgreSQL as the shared accounting store and retain Firebase Authentication as the identity provider, as selected by the user. The API must securely verify Firebase ID tokens.
5. Define shared schemas and an idempotent, non-destructive migration with record counts, field-level validation, duplicate handling, checkpoint/backup coverage and a tested rollback before moving any records.
6. Switch one narrow workflow at a time, test web/mobile reads and writes under separate accounts, and keep the old source intact until reconciliation succeeds.

**Status:** Baseline audit complete and target architecture selected. No conversion has started. Firebase inventory is blocked on service-account IAM permissions; migration planning and implementation remain pending.
