# LECOVA Supabase — Stage 3 report: business rules in the database

Date: 2026-12-21 · Branch: `lecova-supabase` · Scope: **local Supabase only, dummy data only**.
The hosted LECOVA Supabase project was not touched. LHR was not touched. The existing app is unchanged.

## What changed
New migration `supabase/migrations/20261221140000_business_rules.sql`. The write rules from the Express API
(`artifacts/api-server/src/routes` and `src/services`) now live in the database, so web, mobile and
anything else that reaches the API follow the same rules.

### Functions the apps will call (`/rest/v1/rpc/<name>`, signed-in users only)
| Function | Replaces (Express) | Who |
|---|---|---|
| `create_transaction` | `POST /transactions` | owner, editor |
| `find_duplicate_transactions` | duplicate check in `ledger.ts` | members |
| `confirm_document`, `attach_document` | `POST /documents/:id/confirm`, `/attach` | owner, editor |
| `create_business` | `POST /businesses` | any signed-in user (max 5) |
| `add_business_member`, `set_member_role`, `remove_business_member` | new (no Express equivalent) | owner (members may leave) |
| `create_invoice`, `update_invoice`, `duplicate_invoice`, `mark_invoice_sent`, `record_invoice_payment`, `void_invoice` | `/invoices…` | owner, editor |
| `create_import_batch`, `commit_import`, `discard_import` | `/imports…` | owner, editor |
| `create_platform_earning`, `platform_payout_matches`, `reconcile_platform_payout`, `unreconcile_platform_payout` | `/platform-earnings…` | owner, editor |
| `run_recurring` | `POST /recurring/run` | owner, editor |

The rules carried over unchanged:
- **Repeat-safe saves:** saves are idempotent by `clientRef`.
- **Duplicate warning:** a save is flagged as a likely duplicate when the same amount appears within ±3 days. Platform statements are flagged when the platform and period match an existing one.
- **Invoices:**
  - Numbers come from a locked counter and skip numbers already used.
  - Discounts reduce the VAT pro rata.
  - Part payments are allowed.
  - Paid, part-paid and void invoices are locked.
  - A payment creates an income record carrying its share of the VAT.
- **Bank import:** likely duplicates are set aside; nothing is added to the records until the person approves the rows.
- **Platform matching:** a matched deposit is left out of the totals, so the income is not counted twice.
- **Recurring items:** they use UK dates and are safe to run twice.

Errors return proper HTTP statuses: 400 invalid, 401 signed out, 403 role too low, 404 not found or someone else's business, 409 conflict. Each error includes a stable `hint` code such as `possible_duplicate`; duplicate matches are listed in `details`.

### Filled in automatically
- **Records:** the tax year (6 April to 5 April) and the net amount are always worked out by the database; income is never marked allowable.
- **Journeys and platform statements:** the tax year is always worked out by the database.
- **Recurring rules:** a new rule starts on its start date.

### Locked from direct editing
These fields can now only be changed by the functions above:
- invoice links, import links and recurring links on a record;
- "left out of totals" and platform matching;
- a statement's matched deposit;
- the recurring schedule;
- the amounts read from a bank statement.

New safety checks:
- A matched deposit cannot be deleted, or have its amount changed.
- A matched statement cannot be deleted, or have its payout changed.
- Bank statement rows can no longer be changed once imported.

### Audit trail (automatic)
Every create, change and delete on the financial tables is logged by a trigger, so nothing can skip it. The financial tables are records, invoices, platform statements, journeys, contacts, vehicles, documents, recurring rules, businesses, members, imports, VAT and payroll.

Each entry records:
- who made the change;
- which fields changed;
- before and after values, for money, date and status fields only.

Descriptions, notes and customer names are never copied. Entries are labelled with the action that caused them, for example `via: invoice.payment`. Only the owner can read the audit trail, and nobody can edit or delete it.

## Tests and results
- `supabase db reset` (from empty) then `supabase test db`: **186/186 pass**.
  - `01_schema`: 35 tests. One test changed: the tax year is now worked out from the date, so a wrongly formatted tax year is replaced instead of rejected.
  - `02_rls`: 50 tests. Inserts no longer pass a tax year, and the audit check now expects more than one entry.
  - New `03_business_rules`: 101 tests covering every function, role, error and edge case above.
- **Invoice maths cross-check:** 2,000 random invoices were compared against exact decimal arithmetic. **2,000/2,000 match.**
- **API checks with dummy sign-ins:**

| Check | Result |
|---|---|
| Alice `create_invoice` (3 × £25 + 20% VAT) | 200, INV-0001, £75 + £15 = £90, draft |
| Alice `record_invoice_payment` (full) | 200, paid, £90, paid date set |
| Bob `mark_invoice_sent` on Alice's invoice | 404 `not_found` |
| Alice saves a likely duplicate | 409 `possible_duplicate`, with the matching record listed |
| Bob `create_transaction` for Alice's business | 404 |
| Signed out `create_business` | 401 |
| Internal helper via `/rpc` | 404 (not reachable) |
| Alice's audit trail | invoice.create, transaction.create (via invoice.payment), invoice.update (draft → paid) |
| Bob reads Alice's audit trail | 0 rows |

- `supabase db lint`: no issues in LECOVA code. The only finding is the known error inside Supabase's own `extensions.apply_pg_net_grants`.

## Problems found and differences from the current app
1. **A bug that already exists in the current app: invoice totals can be up to 3p wrong.**
   - The Express code uses floating-point maths. For example, 1.5 × £44.41 = £66.615 should round to £66.62, but the app produces £66.61.
   - In the random test, 122 of 2,000 invoices (6%) were off by 1p to 3p.
   - The database uses exact decimal maths.
   - **Recommendation:** in stages 7–8, show the totals the database returns instead of recalculating them on the device.
   - Existing saved invoices are not recalculated. A draft edited later may move by a penny.
2. **Other businesses now look "not found" (404) instead of "forbidden" (403)**, so nobody can learn that a business exists.
3. **Import duplicate matching now picks the closest date** when several records match. Express used whichever it found first.
4. **Team members can now be managed** (add an existing account, change role, remove). Express had no endpoints for this. Removing someone removes their access only; no records are deleted.
5. **The `categories` table is a leftover that the app never reads.** Both apps use the built-in category list in `lib/contracts`. Stage 2 said stage 3 would fill it in; that is not needed, so the table was left empty and unused.
6. **The default "allowable" categories and the delivery-platform name list now exist in two places:** the database and `lib/contracts`/`categories.ts`. If either list changes, both must be updated. A cross-check test can be added in stage 7.

## Not in this stage (planned)
- **Reports** (profit and loss, tax estimate, dashboard, mileage claim, cash flow) are still calculated by the existing TypeScript code. Stage 5 or 7 will decide between running them in an Edge Function and running them in the apps from shared code.
- **Reading files** (CSV, Excel, PDF parsing, receipt OCR) and invoice PDFs: stages 5–6.
- **Beta invite admin and invite-only sign-up:** stage 5. **File storage:** stage 4.
- **Large imports:** Supabase stops a single request after 8 seconds for signed-in users. Very large statements (thousands of rows) must be timed before launch.

## Rollback
Local only: run `git revert <this commit>`, or delete `20261221140000_business_rules.sql` and run `supabase db reset`. Nothing hosted exists.
