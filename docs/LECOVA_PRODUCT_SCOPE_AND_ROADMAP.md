# LECOVA Product Scope and Roadmap

## Purpose and status

This is the target product scope and staged implementation roadmap for LECOVA. It does not imply that every listed feature is already available. Product pages, onboarding and release notes must distinguish shipped capabilities from planned work.

## Product positioning

LECOVA is one UK-focused accounting platform for:

- Sole traders and freelancers
- Self-employed delivery riders, couriers and delivery drivers
- Tradespeople, cleaners, contractors and other independent businesses
- Small businesses and limited companies

Do not create separate applications for each business type. Tailor onboarding, dashboard summaries and shortcuts to the user's business profile while keeping common accounting functionality available to every profile.

## Business profiles

During onboarding, let users select a business structure and one or more relevant activities.

**Structures:** sole trader, limited company and other supported structures.

**Activities:** delivery rider, courier, tradesperson, freelancer, retail, professional services, cleaning, construction and other self-employed or small-business activities.

Limited companies require appropriate company accounting and tax treatment; do not apply sole-trader tax calculations to them.

## Shared accounting platform

Business profiles share the same accounting engine and, at the target state, the same backend and data store. Common capabilities include:

- Income and expenses
- Invoices, including duplication
- Customer and supplier records
- VAT
- Mileage and vehicles
- Document capture and bank-statement import
- Excel and CSV exports, with Google Sheets integration when implemented
- Financial reporting and tax preparation
- An AI accounting assistant when implemented and clearly described

### Core record requirements

Income records should support customer details, payment date, category, payment method and supporting documents. Expense records should support categories, supplier details, VAT, payment method, receipts, business-use percentage and duplicate warnings.

Invoice management should support creating and editing invoices, customer details, line items, VAT, discounts, due dates, payment tracking, paid/unpaid/overdue statuses, PDF generation, and email or sharing when those delivery features are implemented. Copying an invoice must create a new draft with its own unique invoice number and record; it must never modify the original.

### Current architecture and gap

- Since stage 11 (branch `lecova-supabase`), the web app and the mobile app both use one LECOVA Supabase project: Supabase Auth for sign-in, PostgreSQL with Row Level Security for records, private Storage for documents, and Edge Functions for reports, exports and upload checks. They share the same data and the same server-side rules.
- The earlier stores (the web app's Replit PostgreSQL database through the Express API, and the mobile app's Firebase Authentication and Firestore) were retired. Firebase held only dummy data, so nothing was migrated (stage 9 decision).
- Feature status by platform is in `docs/FEATURE_PARITY.md`. Parity is claimed only where it is tested; a test on a real phone in Expo Go is still outstanding.

## Delivery-worker capabilities

Support Uber Eats, Deliveroo, Just Eat, independent delivery companies and other platforms. Keep separate, auditable records for:

- Gross daily and weekly earnings
- Platform commissions and fees
- Bonuses and incentives
- Cash tips
- Refunds and adjustments
- Actual payouts and weekly platform statements

Gross earnings, deductions and payouts must remain distinct to prevent double counting. Plan PDF and CSV statement upload with assisted extraction and user review before saving.

## Vehicles, expenses and journeys

Support bicycles, electric bicycles, motorcycles, scooters, cars, electric cars, vans and electric vans. Maintain per-vehicle journeys, mileage, expenses, maintenance, insurance and supporting documents.

Expense types include vehicle purchases, repairs, servicing, tyres and parts, safety equipment, delivery bags, phone and mobile data, business insurance and other business costs. Allow business-use percentage allocation for mixed-use expenses. Category suggestions must remain editable by the user.

Users must be able to enter journeys manually, including date, start, destination, purpose, distance, vehicle type, business miles and optional notes. GPS-assisted tracking is optional and requires explicit permission. Keep mileage logs separate from deductible-expense calculations.

Use configurable HMRC rules for the relevant business type, vehicle and tax year. Do not automatically apply employee bicycle mileage allowances as sole-trader deductions or apply a mileage method where the user or vehicle is not eligible.

## Documents and statement imports

Plan mobile camera capture, website webcam capture where available, image/PDF upload, multi-page documents, receipt and invoice scanning, OCR and assisted field identification. Extract supplier, invoice number, dates, descriptions, net, VAT and gross amounts. Let users review and correct extracted values before saving, and securely retain the original document with its accounting record. Do not automatically post uncertain extractions.

Bank-statement conversion should support PDF and supported transaction files, extracting transaction date, description, money in, money out and balance. Include duplicate detection, category suggestions, transaction review, opening/closing balance checks and balance verification. Users must classify transactions; do not assume every incoming transaction is business income or every outgoing transaction is an allowable expense.

Google Sheets export requires secure Google authentication and appropriate user permissions. Do not expose Google credentials in frontend code.

## AI assistant safeguards

When implemented, the assistant may answer questions using the authenticated user's actual accounting data, such as monthly income, expenses, overdue invoices, estimated profit, mileage or financial-year summaries. Enforce the user's data permissions, avoid inventing figures and do not modify accounting records without explicit confirmation.

## Dashboards and tax preparation

Provide tailored views without creating separate financial systems:

- **Sole traders:** income, expenses, estimated profit and tax preparation
- **Delivery workers:** platform earnings, tips, fees, vehicle costs and mileage
- **Small businesses:** customers, suppliers, invoices, expenses and reporting
- **Limited companies:** company-appropriate accounting and tax treatment

The financial overview should distinguish total business income, platform and other income, platform fees, recorded expenses, estimated business profit, estimated taxable profit and actual tax liability. Include monthly and yearly summaries, mileage, outstanding invoices and any tax reserve estimate.

Tax preparation should use the UK tax year (6 April to 5 April) and organize income, expenses, mileage, platform statements, receipts and profit-and-loss summaries. Plan downloadable Excel and PDF reports. Tax calculations must be configurable by tax year, explain their assumptions and be clearly marked as estimates—not professional tax advice or an actual tax liability.

Use GBP and UK date formatting. Making Tax Digital compatibility and future HMRC integrations are roadmap items. Research current HMRC rules before implementing calculations. Do not claim HMRC approval, MTD compatibility, tax filing functionality or a live HMRC connection unless verified and shipped.

## Beginner experience and platform parity

Keep onboarding and routine tasks understandable to people new to accounting. Include guided income and expense entry, clear explanations, weekly earnings summaries and easy monthly reports. Provide camera receipt capture on mobile and equivalent upload or webcam support on the website where implemented.

The target is equivalent supported functionality on web and mobile, with shared records, validation, permissions and accounting calculations. Add automated tests for cross-platform behavior and access controls. Do not describe a button or integration as functional until it works end to end.

## Implementation order

Complete and test one stage at a time. Do not start all modules simultaneously.

1. **Audit the existing app and architecture.** Inventory current screens, APIs, schemas, data and gaps. Protect existing records.
2. **Plan and implement the shared backend and synchronization.** Select the target data architecture, define the shared model and permissions, and create a non-destructive migration and rollback plan before moving data.
3. **Improve core accounting.** Strengthen shared income, expense and accounting workflows.
4. **Add invoice management.** Include invoice duplication and the related customer/supplier workflows.
5. **Add camera scanning and OCR.** Support receipt and document capture, with user review of extracted values.
6. **Add statement import and assisted conversion.** Include bank-statement conversion and delivery-platform statement extraction, with review and separate gross, deduction and payout records.
7. **Add exports.** Support Excel and CSV first, then Google Sheets only when the integration is connected and tested.
8. **Add vehicle and mileage management.** Cover the supported vehicle types, journeys, expenses and eligible mileage methods.
9. **Add tailored dashboards.** Support sole traders, delivery workers and small businesses while preserving shared accounting functionality.
10. **Add the AI assistant.** Clearly state supported tasks and limitations; do not imply unavailable accounting automation.
11. **Add financial reporting.** Make figures traceable to source records and validated calculations.
12. **Add UK tax preparation and compliance integrations.** Use tax-year-specific rules, explain estimates and validate any claimed external integration.

## Acceptance criteria for every stage

- Preserve existing data and functionality; review and test migrations before execution.
- No dummy buttons or non-functional interfaces.
- Keep integrations and AI capabilities truthful and accurately labeled.
- Make calculations accurate, auditable, validated and tax-year specific where applicable.
- Enforce secure account-level access and verify web/mobile parity for supported features.
- Keep invoice duplication non-destructive; require user review of OCR and imported transactions; keep AI assistance read-only unless the user explicitly confirms a change.
- Test the stage's behavior and document the result, limitations and outstanding work before moving to the next stage.

Development and data-protection procedures for this roadmap are in `docs/LECOVA_SAFE_DEVELOPMENT_GUIDELINES.md`.
