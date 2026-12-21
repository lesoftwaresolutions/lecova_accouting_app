import { createInsertSchema } from "drizzle-zod";
import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { z } from "zod/v4";

/*
 * LECOVA schema.
 *
 * Every change made after the 2026-12-21 baseline is ADDITIVE: new tables and
 * new nullable/defaulted columns only. No existing column is renamed, retyped
 * or dropped, so existing rows remain valid. The reviewed SQL for these
 * changes is in lib/db/migrations/0001_shared_backend.sql (with a matching
 * rollback file).
 *
 * Money is stored as numeric(12,2) pounds, as in the original schema. The API
 * converts to integer pence for arithmetic (see api-server/src/lib/money.ts).
 */

const createdAt = () =>
  timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const money = (name: string) => numeric(name, { precision: 12, scale: 2 });

export const profilesTable = pgTable("profiles", {
  id: uuid("id").defaultRandom().primaryKey(),
  fullName: text("full_name").notNull(),
  businessType: text("business_type").notNull().default("sole_trader"),
  utrNumber: text("utr_number"),
  accountingBasis: text("accounting_basis").notNull().default("cash"),
  taxYearStart: text("tax_year_start").notNull().default("6 April"),
  createdAt: createdAt(),
  // Added: link to the Firebase Authentication user (identity provider).
  firebaseUid: text("firebase_uid").unique(),
  email: text("email"),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
});

export const businessesTable = pgTable("businesses", {
  id: uuid("id").defaultRandom().primaryKey(),
  ownerId: uuid("owner_id").references(() => profilesTable.id),
  name: text("name").notNull(),
  // sole_trader | limited_company | partnership | other
  type: text("type").notNull().default("sole_trader"),
  vatRegistered: boolean("vat_registered").notNull().default(false),
  vatNumber: text("vat_number"),
  createdAt: createdAt(),
  // Added
  activities: jsonb("activities").notNull().default([]),
  currency: text("currency").notNull().default("GBP"),
  // england_wales_ni | scotland — affects income tax estimates only
  taxRegion: text("tax_region").notNull().default("england_wales_ni"),
  accountingBasis: text("accounting_basis").notNull().default("cash"),
  // Financial year start (limited companies). Sole traders use the UK tax year.
  financialYearStartMonth: integer("financial_year_start_month").notNull().default(4),
  financialYearStartDay: integer("financial_year_start_day").notNull().default(6),
  invoicePrefix: text("invoice_prefix").notNull().default("INV"),
  nextInvoiceNumber: integer("next_invoice_number").notNull().default(1),
  defaultPaymentTermsDays: integer("default_payment_terms_days").notNull().default(30),
  address: text("address"),
  companyNumber: text("company_number"),
  isDemo: boolean("is_demo").notNull().default(false),
});

// Added: who may access a business, and with what role.
export const businessMembersTable = pgTable(
  "business_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id").notNull().references(() => businessesTable.id),
    profileId: uuid("profile_id").notNull().references(() => profilesTable.id),
    // owner | editor | viewer
    role: text("role").notNull().default("owner"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("business_members_unique").on(t.businessId, t.profileId)],
);

// Added: invite-only beta allowlist. Enforced server-side.
export const betaInvitesTable = pgTable("beta_invites", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  note: text("note"),
  revoked: boolean("revoked").notNull().default(false),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  createdAt: createdAt(),
});

// Customers and suppliers. Original table name kept ("clients").
export const clientsTable = pgTable("clients", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  name: text("name").notNull(),
  email: text("email"),
  address: text("address"),
  // Added
  kind: text("kind").notNull().default("customer"), // customer | supplier | both
  phone: text("phone"),
  vatNumber: text("vat_number"),
  notes: text("notes"),
  archived: boolean("archived").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
});

export const invoicesTable = pgTable(
  "invoices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id").notNull().references(() => businessesTable.id),
    clientId: uuid("client_id").references(() => clientsTable.id),
    invoiceNumber: text("invoice_number").notNull(),
    issueDate: date("issue_date", { mode: "string" }).notNull(),
    dueDate: date("due_date", { mode: "string" }).notNull(),
    lineItems: jsonb("line_items").notNull().default([]),
    subtotal: money("subtotal").notNull().default("0"),
    vatAmount: money("vat_amount").notNull().default("0"),
    total: money("total").notNull().default("0"),
    // draft | sent | paid | void   (overdue is derived from due date)
    status: text("status").notNull().default("draft"),
    // Added
    discount: money("discount").notNull().default("0"),
    amountPaid: money("amount_paid").notNull().default("0"),
    paidAt: date("paid_at", { mode: "string" }),
    notes: text("notes"),
    currency: text("currency").notNull().default("GBP"),
    customerName: text("customer_name"),
    customerEmail: text("customer_email"),
    customerAddress: text("customer_address"),
    duplicatedFromId: uuid("duplicated_from_id"),
    incomeTransactionId: uuid("income_transaction_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  },
  (t) => [uniqueIndex("invoices_business_number_unique").on(t.businessId, t.invoiceNumber)],
);

export const transactionsTable = pgTable(
  "accounting_transactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id").notNull().references(() => businessesTable.id),
    kind: text("kind").notNull(), // income | expense
    date: date("date", { mode: "string" }).notNull(),
    source: text("source"),
    description: text("description").notNull(),
    amount: money("amount").notNull(), // gross amount in pounds
    category: text("category").notNull(),
    allowable: boolean("allowable").notNull().default(true),
    taxYear: text("tax_year").notNull(),
    receiptUrl: text("receipt_url"),
    createdAt: createdAt(),
    // Added
    netAmount: money("net_amount"),
    vatAmount: money("vat_amount"),
    vatRate: numeric("vat_rate", { precision: 5, scale: 2 }),
    paymentMethod: text("payment_method"),
    contactId: uuid("contact_id"),
    documentId: uuid("document_id"),
    vehicleId: uuid("vehicle_id"),
    invoiceId: uuid("invoice_id"),
    recurringRuleId: uuid("recurring_rule_id"),
    importRowId: uuid("import_row_id"),
    businessUsePercent: integer("business_use_percent").notNull().default(100),
    notes: text("notes"),
    // Client-generated idempotency key: a retried save never creates a duplicate.
    clientRef: text("client_ref"),
    // A bank deposit matched to a platform payout is excluded from income totals
    // because the platform earnings record already counts the gross income.
    excludedFromTotals: boolean("excluded_from_totals").notNull().default(false),
    exclusionReason: text("exclusion_reason"),
    platformEarningId: uuid("platform_earning_id"),
    createdBy: uuid("created_by"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("transactions_business_client_ref_unique").on(t.businessId, t.clientRef),
    index("transactions_business_date_idx").on(t.businessId, t.date),
  ],
);

// Added: vehicle profiles.
export const vehiclesTable = pgTable("vehicles", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  name: text("name").notNull(),
  // bicycle | e_bicycle | motorcycle | scooter | car | electric_car | van | electric_van
  type: text("type").notNull(),
  registration: text("registration"),
  // simplified_mileage | actual_costs | undecided
  claimMethod: text("claim_method").notNull().default("undecided"),
  businessUsePercent: integer("business_use_percent").notNull().default(100),
  active: boolean("active").notNull().default(true),
  notes: text("notes"),
  createdAt: createdAt(),
});

export const mileageLogsTable = pgTable(
  "mileage_logs",
  {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  date: date("date", { mode: "string" }).notNull(),
  purpose: text("purpose").notNull(),
  miles: numeric("miles", { precision: 12, scale: 2 }).notNull(),
  // Legacy snapshot columns. Reports recalculate claims from the tax rules
  // engine at report time; these are not used as the source of truth.
  rateUsed: numeric("rate_used", { precision: 6, scale: 2 }).notNull().default("0.45"),
  amountClaimed: money("amount_claimed").notNull(),
  taxYear: text("tax_year").notNull(),
  // Added
  vehicleId: uuid("vehicle_id"),
  isBusiness: boolean("is_business").notNull().default(true),
  startLocation: text("start_location"),
  endLocation: text("end_location"),
  odometerStart: numeric("odometer_start", { precision: 12, scale: 1 }),
  odometerEnd: numeric("odometer_end", { precision: 12, scale: 1 }),
  notes: text("notes"),
  clientRef: text("client_ref"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("mileage_business_client_ref_unique").on(t.businessId, t.clientRef)],
);

// Added: securely stored source documents (receipts, invoices, statements).
export const documentsTable = pgTable(
  "documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id").notNull().references(() => businessesTable.id),
    uploadedBy: uuid("uploaded_by"),
    // receipt | purchase_invoice | bank_statement | platform_statement | vehicle | other
    kind: text("kind").notNull().default("receipt"),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    storageKey: text("storage_key").notNull(),
    encrypted: boolean("encrypted").notNull().default(false),
    // uploaded | needs_review | confirmed | failed | discarded
    status: text("status").notNull().default("uploaded"),
    extraction: jsonb("extraction"),
    extractionError: text("extraction_error"),
    transactionId: uuid("transaction_id"),
    vehicleId: uuid("vehicle_id"),
    createdAt: createdAt(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("documents_business_sha_unique").on(t.businessId, t.sha256)],
);

// Added: bank statement import staging. Nothing becomes a confirmed
// transaction until the user approves the rows.
export const importBatchesTable = pgTable("import_batches", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  documentId: uuid("document_id"),
  sourceType: text("source_type").notNull(), // csv | xlsx | pdf
  status: text("status").notNull().default("review"), // review | imported | discarded
  rowCount: integer("row_count").notNull().default(0),
  openingBalance: money("opening_balance"),
  closingBalance: money("closing_balance"),
  balanceCheck: jsonb("balance_check"),
  warnings: jsonb("warnings").notNull().default([]),
  createdBy: uuid("created_by"),
  createdAt: createdAt(),
  importedAt: timestamp("imported_at", { withTimezone: true }),
});

export const importRowsTable = pgTable(
  "import_rows",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    batchId: uuid("batch_id").notNull().references(() => importBatchesTable.id),
    businessId: uuid("business_id").notNull().references(() => businessesTable.id),
    rowIndex: integer("row_index").notNull(),
    date: date("date", { mode: "string" }),
    description: text("description").notNull().default(""),
    moneyIn: money("money_in"),
    moneyOut: money("money_out"),
    balance: money("balance"),
    confidence: numeric("confidence", { precision: 4, scale: 2 }),
    suggestedCategory: text("suggested_category"),
    duplicateOfTransactionId: uuid("duplicate_of_transaction_id"),
    duplicateReason: text("duplicate_reason"),
    // pending | import | skip
    decision: text("decision").notNull().default("pending"),
    kind: text("kind"),
    category: text("category"),
    allowable: boolean("allowable"),
    transactionId: uuid("transaction_id"),
    raw: jsonb("raw"),
    issues: jsonb("issues").notNull().default([]),
  },
  (t) => [index("import_rows_batch_idx").on(t.batchId)],
);

// Added: delivery and courier platform earnings, kept separate from payouts.
export const platformEarningsTable = pgTable("platform_earnings", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  platform: text("platform").notNull(), // uber_eats | deliveroo | just_eat | other
  platformName: text("platform_name"),
  periodStart: date("period_start", { mode: "string" }).notNull(),
  periodEnd: date("period_end", { mode: "string" }).notNull(),
  grossEarnings: money("gross_earnings").notNull().default("0"),
  tips: money("tips").notNull().default("0"),
  bonuses: money("bonuses").notNull().default("0"),
  fees: money("fees").notNull().default("0"),
  adjustments: money("adjustments").notNull().default("0"),
  refundsDeductions: money("refunds_deductions").notNull().default("0"),
  payout: money("payout").notNull().default("0"),
  payoutDate: date("payout_date", { mode: "string" }),
  taxYear: text("tax_year").notNull(),
  documentId: uuid("document_id"),
  reconciledTransactionId: uuid("reconciled_transaction_id"),
  notes: text("notes"),
  clientRef: text("client_ref"),
  createdAt: createdAt(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

// Added: recurring income/expense templates (generated on request, never silently).
export const recurringRulesTable = pgTable("recurring_rules", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  kind: text("kind").notNull(),
  description: text("description").notNull(),
  category: text("category").notNull(),
  amount: money("amount").notNull(),
  allowable: boolean("allowable").notNull().default(true),
  frequency: text("frequency").notNull(), // weekly | monthly | quarterly | yearly
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }),
  nextDate: date("next_date", { mode: "string" }).notNull(),
  contactId: uuid("contact_id"),
  active: boolean("active").notNull().default(true),
  createdAt: createdAt(),
});

// Added: audit trail of important financial actions.
export const auditLogTable = pgTable(
  "audit_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id"),
    profileId: uuid("profile_id"),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id"),
    details: jsonb("details"),
    createdAt: createdAt(),
  },
  (t) => [index("audit_log_business_idx").on(t.businessId, t.createdAt)],
);

export const vatReturnsTable = pgTable("vat_returns", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  periodStart: date("period_start", { mode: "string" }).notNull(),
  periodEnd: date("period_end", { mode: "string" }).notNull(),
  outputVat: money("output_vat").notNull().default("0"),
  inputVat: money("input_vat").notNull().default("0"),
  netVatDue: money("net_vat_due").notNull().default("0"),
  submitted: boolean("submitted").notNull().default(false),
});

export const payrollEmployeesTable = pgTable("payroll_employees", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  fullName: text("full_name").notNull(),
  annualSalary: money("annual_salary").notNull().default("0"),
  niNumber: text("ni_number"),
  active: boolean("active").notNull().default(true),
});

export const payrollRunsTable = pgTable("payroll_runs", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id").notNull().references(() => businessesTable.id),
  payDate: date("pay_date", { mode: "string" }).notNull(),
  periodLabel: text("period_label").notNull(),
  status: text("status").notNull().default("estimate"),
});

export const payslipsTable = pgTable("payslips", {
  id: uuid("id").defaultRandom().primaryKey(),
  payrollRunId: uuid("payroll_run_id").notNull().references(() => payrollRunsTable.id),
  employeeId: uuid("employee_id").notNull().references(() => payrollEmployeesTable.id),
  grossPay: money("gross_pay").notNull().default("0"),
  tax: money("tax").notNull().default("0"),
  ni: money("ni").notNull().default("0"),
  netPay: money("net_pay").notNull().default("0"),
});

export const selfAssessmentSummariesTable = pgTable("self_assessment_summaries", {
  id: uuid("id").defaultRandom().primaryKey(),
  profileId: uuid("profile_id").notNull().references(() => profilesTable.id),
  taxYear: text("tax_year").notNull(),
  totalTurnover: money("total_turnover").notNull().default("0"),
  totalAllowableExpenses: money("total_allowable_expenses").notNull().default("0"),
  netProfit: money("net_profit").notNull().default("0"),
  expenseBreakdown: jsonb("expense_breakdown").notNull().default([]),
  generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const categoriesTable = pgTable("categories", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  hmrcBox: text("hmrc_box"),
  isDisallowable: boolean("is_disallowable").notNull().default(false),
});

export const insertTransactionSchema = createInsertSchema(transactionsTable).omit({
  id: true,
  createdAt: true,
});
export type InsertTransaction = z.infer<typeof insertTransactionSchema>;
export type Transaction = typeof transactionsTable.$inferSelect;

export const insertMileageSchema = createInsertSchema(mileageLogsTable).omit({ id: true });
export type InsertMileage = z.infer<typeof insertMileageSchema>;
export type Mileage = typeof mileageLogsTable.$inferSelect;
export type Business = typeof businessesTable.$inferSelect;
export type Profile = typeof profilesTable.$inferSelect;
export type Invoice = typeof invoicesTable.$inferSelect;
export type Vehicle = typeof vehiclesTable.$inferSelect;
export type DocumentRecord = typeof documentsTable.$inferSelect;
export type PlatformEarning = typeof platformEarningsTable.$inferSelect;
