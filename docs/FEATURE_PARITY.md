# LECOVA feature parity (web and mobile on Supabase)

Status as of 2026-12-27 on branch `lecova-supabase`. Both apps use the same LECOVA Supabase project and share all data. "Tested" means tested automatically with dummy data, locally and (stage 10) on the hosted project. Nothing has been tested by real users or on a real phone yet.

The earlier table for the Express API server and Firebase is in git history (before stage 11).

| Feature | Rules enforced by | Web | Mobile (Expo Go) | How verified |
|---|---|---|---|---|
| Supabase sign-in, confirmed email, invite-only sign-up, revocation | Database (sign-up hook, access checks on every request) and Edge Functions | Yes, including password reset | Yes; a password reset is finished on the website | Database tests; function tests; web and phone browser tests |
| Business onboarding, roles (owner/editor/viewer) | Database | Yes | Create business | Database tests |
| Per-business data isolation | Database security rules, same-business links | – | – | Database tests; function tests; review attack checks |
| Income and expenses, categories, VAT split, business-use % | Database | Yes | Add and list | Database tests; data-layer reference test; web tests |
| Duplicate warning with "save anyway" | Database | Yes | Yes | Database tests; reference test |
| Retry-safe saves | Database | Yes | Yes | Database tests |
| Invoices: create, number, duplicate, mark sent, payments, PDF | Database; PDF in the `exports` function | Yes | Create, duplicate, mark sent, mark paid; no PDF on the phone | Database tests; reference test; web tests |
| Contacts, recurring items | Database | Yes | – (web only) | Database tests; reference test |
| Receipt reading (OCR) with review before saving | File checked by the `documents-intake` function; reading on the device | Upload or webcam | Camera, photo library or file | Intake tests; OCR accuracy test (64/65 fields on dummy receipts) |
| Bank statement import, review, duplicates | Database | Yes | Yes | Database tests; reference test |
| Vehicles with HMRC rules; journeys; mileage summary | Database; reports in the `reports` function | Yes | Yes | Report tests (recorded answers) |
| Delivery platform statements; payout matching | Database | Yes | Yes | Database tests; reference test |
| Profit and loss, cash flow, tax summary (estimates) | `reports` function | Yes | P&L view; tax summary on web | Report tests |
| CSV / Excel exports | `exports` function | Yes | – (web only, so files are not left on phones) | Report tests; web tests |
| Assistant (answers from the user's own records, no paid AI) | `reports` function, 30 questions a minute | Yes | Yes | Report tests |
| Documents library | Private Storage bucket; files cannot be overwritten or deleted by users | Yes | Upload via scan/import | Storage and intake tests |
| Audit log of changes | Database; owners can read, nobody can change | – | – | Database tests |
| Beta invite admin | Database (administrators only) | Yes (settings) | – | Database tests; web tests |
| HMRC filing / MTD submission | **Not built** | No | No | The product must not claim it |
| VAT returns, payroll | Existing pages, records only; no VAT return (9-box) or payroll calculations | Existing pages | – | Not checked by an accountant |

## Known gaps

- Not yet run on a real phone in Expo Go.
- OCR has only been checked on dummy images. Real receipts will sometimes need correcting at the review step.
- Tax figures are estimates and need checking by a qualified accountant before launch (see the review in PR #1).
- No beta data was migrated: Firebase held only dummy data (stage 9 decision).
