/**
 * LECOVA shared API contracts.
 *
 * One source of truth for request validation (server), and for request and
 * response types (web and mobile). Amounts in requests and responses are
 * pounds (GBP) as numbers with at most two decimal places; the server does
 * all arithmetic in integer pence.
 */
import { z } from "zod";

// ---------------------------------------------------------------------------
// Reference data
// ---------------------------------------------------------------------------

export const BUSINESS_TYPES = [
  { value: "sole_trader", label: "Sole trader / self-employed" },
  { value: "limited_company", label: "Limited company" },
  { value: "partnership", label: "Partnership" },
  { value: "other", label: "Other" },
] as const;
export type BusinessType = (typeof BUSINESS_TYPES)[number]["value"];

export const ACTIVITIES = [
  { value: "delivery_rider", label: "Delivery rider" },
  { value: "courier", label: "Courier / delivery driver" },
  { value: "tradesperson", label: "Tradesperson" },
  { value: "freelancer", label: "Freelancer" },
  { value: "contractor", label: "Independent contractor" },
  { value: "retail", label: "Retail" },
  { value: "professional_services", label: "Professional services" },
  { value: "cleaning", label: "Cleaning" },
  { value: "construction", label: "Construction" },
  { value: "other", label: "Other" },
] as const;

export const VEHICLE_TYPES = [
  { value: "bicycle", label: "Bicycle" },
  { value: "e_bicycle", label: "Electric bicycle" },
  { value: "motorcycle", label: "Motorcycle" },
  { value: "scooter", label: "Scooter (motor scooter / moped)" },
  { value: "car", label: "Car" },
  { value: "electric_car", label: "Electric car" },
  { value: "van", label: "Van" },
  { value: "electric_van", label: "Electric van" },
] as const;
export type VehicleType = (typeof VEHICLE_TYPES)[number]["value"];

export const PLATFORMS = [
  { value: "uber_eats", label: "Uber Eats" },
  { value: "deliveroo", label: "Deliveroo" },
  { value: "just_eat", label: "Just Eat" },
  { value: "other", label: "Other platform" },
] as const;

export const PAYMENT_METHODS = [
  "bank_transfer",
  "card",
  "cash",
  "direct_debit",
  "platform_payout",
  "other",
] as const;

/**
 * Expense categories grouped by the self-employment (SA103) expense headings.
 * `allowable: false` means normally disallowable for tax (still recorded).
 * Users can always override the allowable flag on a record.
 */
export const EXPENSE_CATEGORIES = [
  { value: "Cost of goods bought for resale", group: "Cost of goods", allowable: true },
  { value: "Vehicle fuel and charging", group: "Car, van and travel expenses", allowable: true },
  { value: "Vehicle repairs and servicing", group: "Car, van and travel expenses", allowable: true },
  { value: "Vehicle insurance", group: "Car, van and travel expenses", allowable: true },
  { value: "Vehicle tax, MOT and parking", group: "Car, van and travel expenses", allowable: true },
  { value: "Travel", group: "Car, van and travel expenses", allowable: true },
  { value: "Wages and staff costs", group: "Wages, salaries and other staff costs", allowable: true },
  { value: "Rent, rates, power and insurance", group: "Rent, rates, power and insurance costs", allowable: true },
  { value: "Insurance & protective clothing", group: "Rent, rates, power and insurance costs", allowable: true },
  { value: "Repairs and maintenance", group: "Repairs and maintenance of property and equipment", allowable: true },
  { value: "Phone, internet & office costs", group: "Phone, fax, stationery and other office costs", allowable: true },
  { value: "Advertising and marketing", group: "Advertising and business entertainment costs", allowable: true },
  { value: "Business entertainment", group: "Advertising and business entertainment costs", allowable: false },
  { value: "Bank and finance charges", group: "Bank, credit card and other financial charges", allowable: true },
  { value: "Platform fees and commissions", group: "Bank, credit card and other financial charges", allowable: true },
  { value: "Interest on business loans", group: "Interest on bank and other loans", allowable: true },
  { value: "Accountancy and legal fees", group: "Accountancy, legal and other professional fees", allowable: true },
  { value: "Equipment and delivery gear", group: "Other allowable business expenses", allowable: true },
  { value: "Subscriptions and software", group: "Other allowable business expenses", allowable: true },
  { value: "Other allowable costs", group: "Other allowable business expenses", allowable: true },
  { value: "Depreciation", group: "Depreciation and loss/profit on sale", allowable: false },
  { value: "Personal / not business", group: "Not business", allowable: false },
] as const;

export const INCOME_CATEGORIES = [
  "Turnover",
  "Sales",
  "Platform earnings",
  "Tips",
  "Other business income",
  "Not business income",
] as const;

export const DOCUMENT_KINDS = [
  "receipt",
  "purchase_invoice",
  "bank_statement",
  "platform_statement",
  "vehicle",
  "other",
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Use the YYYY-MM-DD date format")
  .refine((value) => {
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }, "Enter a real calendar date");

const pounds = z
  .number()
  .finite()
  .refine((v) => Math.abs(v) < 10_000_000_000, "Amount is too large")
  .refine((v) => Math.abs(Math.round(v * 100) - v * 100) < 1e-6, "Use at most two decimal places");
const positivePounds = pounds.refine((v) => v > 0, "Amount must be greater than zero");
const nonNegativePounds = pounds.refine((v) => v >= 0, "Amount cannot be negative");
const shortText = (max = 240) => z.string().trim().max(max);
const requiredText = (max = 240) => z.string().trim().min(1, "Required").max(max);
const optionalText = (max = 240) => shortText(max).optional().nullable();
const clientRef = z.string().trim().min(8).max(80).optional();
const uuid = z.string().uuid();

// ---------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------

export const BusinessInput = z.object({
  name: requiredText(120),
  type: z.enum(["sole_trader", "limited_company", "partnership", "other"]),
  activities: z.array(z.string().max(40)).max(10).default([]),
  vatRegistered: z.boolean().default(false),
  vatNumber: optionalText(20),
  taxRegion: z.enum(["england_wales_ni", "scotland"]).default("england_wales_ni"),
  financialYearStartMonth: z.number().int().min(1).max(12).optional(),
  financialYearStartDay: z.number().int().min(1).max(31).optional(),
  invoicePrefix: z.string().trim().regex(/^[A-Za-z0-9-]{1,12}$/).optional(),
  defaultPaymentTermsDays: z.number().int().min(0).max(365).optional(),
  address: optionalText(500),
  companyNumber: optionalText(20),
});
export type BusinessInput = z.infer<typeof BusinessInput>;
export const BusinessUpdate = BusinessInput.partial();

export const TransactionInput = z
  .object({
    kind: z.enum(["income", "expense"]),
    date: isoDate,
    description: requiredText(240),
    category: requiredText(100),
    amount: positivePounds, // gross
    vatAmount: nonNegativePounds.optional().nullable(),
    vatRate: z.number().min(0).max(100).optional().nullable(),
    allowable: z.boolean().optional(),
    businessUsePercent: z.number().int().min(0).max(100).optional(),
    paymentMethod: z.enum(PAYMENT_METHODS).optional().nullable(),
    source: optionalText(240),
    notes: optionalText(1000),
    contactId: uuid.optional().nullable(),
    vehicleId: uuid.optional().nullable(),
    documentId: uuid.optional().nullable(),
    clientRef,
    /** Set true to save even though a likely duplicate was found. */
    confirmDuplicate: z.boolean().optional(),
  })
  .refine((v) => v.vatAmount == null || v.vatAmount <= v.amount, {
    message: "VAT cannot exceed the gross amount",
    path: ["vatAmount"],
  });
export type TransactionInput = z.infer<typeof TransactionInput>;

export const TransactionUpdate = z.object({
  kind: z.enum(["income", "expense"]).optional(),
  date: isoDate.optional(),
  description: requiredText(240).optional(),
  category: requiredText(100).optional(),
  amount: positivePounds.optional(),
  vatAmount: nonNegativePounds.optional().nullable(),
  vatRate: z.number().min(0).max(100).optional().nullable(),
  allowable: z.boolean().optional(),
  businessUsePercent: z.number().int().min(0).max(100).optional(),
  paymentMethod: z.enum(PAYMENT_METHODS).optional().nullable(),
  source: optionalText(240),
  notes: optionalText(1000),
  contactId: uuid.optional().nullable(),
  vehicleId: uuid.optional().nullable(),
});

export const ContactInput = z.object({
  name: requiredText(160),
  kind: z.enum(["customer", "supplier", "both"]).default("customer"),
  email: z.string().trim().email().max(254).optional().nullable().or(z.literal("")),
  phone: optionalText(40),
  address: optionalText(500),
  vatNumber: optionalText(20),
  notes: optionalText(1000),
});
export const ContactUpdate = ContactInput.partial().extend({ archived: z.boolean().optional() });

export const InvoiceLineInput = z.object({
  description: requiredText(300),
  quantity: z.number().positive().max(1_000_000),
  unitPrice: nonNegativePounds,
  vatRate: z.number().min(0).max(100).default(0),
});
export type InvoiceLineInput = z.infer<typeof InvoiceLineInput>;

export const InvoiceInput = z.object({
  clientId: uuid.optional().nullable(),
  customerName: requiredText(160),
  customerEmail: z.string().trim().email().max(254).optional().nullable().or(z.literal("")),
  customerAddress: optionalText(500),
  issueDate: isoDate,
  dueDate: isoDate,
  lineItems: z.array(InvoiceLineInput).min(1, "Add at least one line").max(100),
  discount: nonNegativePounds.default(0),
  notes: optionalText(2000),
});
export type InvoiceInput = z.infer<typeof InvoiceInput>;
export const InvoiceUpdate = InvoiceInput.partial();

export const InvoicePaymentInput = z.object({
  paidAt: isoDate,
  amount: positivePounds.optional(),
  /** Create a matching income transaction (default true). */
  recordIncome: z.boolean().default(true),
  paymentMethod: z.enum(PAYMENT_METHODS).optional(),
});

export const VehicleInput = z.object({
  name: requiredText(80),
  type: z.enum([
    "bicycle",
    "e_bicycle",
    "motorcycle",
    "scooter",
    "car",
    "electric_car",
    "van",
    "electric_van",
  ]),
  registration: optionalText(20),
  claimMethod: z.enum(["simplified_mileage", "actual_costs", "undecided"]).default("undecided"),
  businessUsePercent: z.number().int().min(0).max(100).default(100),
  notes: optionalText(1000),
});
export const VehicleUpdate = VehicleInput.partial().extend({ active: z.boolean().optional() });

export const JourneyInput = z
  .object({
    date: isoDate,
    purpose: requiredText(240),
    vehicleId: uuid.optional().nullable(),
    miles: z.number().positive().max(5000).optional(),
    odometerStart: z.number().nonnegative().optional().nullable(),
    odometerEnd: z.number().nonnegative().optional().nullable(),
    startLocation: optionalText(200),
    endLocation: optionalText(200),
    isBusiness: z.boolean().default(true),
    notes: optionalText(1000),
    clientRef,
  })
  .refine(
    (v) =>
      v.miles != null ||
      (v.odometerStart != null && v.odometerEnd != null && v.odometerEnd > v.odometerStart),
    { message: "Enter the miles, or start and end odometer readings", path: ["miles"] },
  );
export type JourneyInput = z.infer<typeof JourneyInput>;

export const PlatformEarningInput = z
  .object({
    platform: z.enum(["uber_eats", "deliveroo", "just_eat", "other"]),
    platformName: optionalText(80),
    periodStart: isoDate,
    periodEnd: isoDate,
    grossEarnings: nonNegativePounds,
    tips: nonNegativePounds.default(0),
    bonuses: nonNegativePounds.default(0),
    fees: nonNegativePounds.default(0),
    adjustments: pounds.default(0),
    refundsDeductions: nonNegativePounds.default(0),
    payout: nonNegativePounds,
    payoutDate: isoDate.optional().nullable(),
    documentId: uuid.optional().nullable(),
    notes: optionalText(1000),
    clientRef,
  })
  .refine((v) => v.periodEnd >= v.periodStart, {
    message: "Period end must be on or after the start",
    path: ["periodEnd"],
  });
export type PlatformEarningInput = z.infer<typeof PlatformEarningInput>;

export const RecurringInput = z.object({
  kind: z.enum(["income", "expense"]),
  description: requiredText(240),
  category: requiredText(100),
  amount: positivePounds,
  allowable: z.boolean().default(true),
  frequency: z.enum(["weekly", "monthly", "quarterly", "yearly"]),
  startDate: isoDate,
  endDate: isoDate.optional().nullable(),
  contactId: uuid.optional().nullable(),
});

export const DocumentConfirmInput = z.object({
  kind: z.enum(["income", "expense"]).default("expense"),
  date: isoDate,
  description: requiredText(240),
  supplier: optionalText(160),
  category: requiredText(100),
  amount: positivePounds,
  vatAmount: nonNegativePounds.optional().nullable(),
  vatRate: z.number().min(0).max(100).optional().nullable(),
  allowable: z.boolean().optional(),
  businessUsePercent: z.number().int().min(0).max(100).optional(),
  paymentMethod: z.enum(PAYMENT_METHODS).optional().nullable(),
  vehicleId: uuid.optional().nullable(),
  confirmDuplicate: z.boolean().optional(),
});

export const ImportRowsDecisionInput = z.object({
  rows: z
    .array(
      z.object({
        id: uuid,
        decision: z.enum(["import", "skip", "pending"]),
        kind: z.enum(["income", "expense"]).optional(),
        category: shortText(100).optional(),
        allowable: z.boolean().optional(),
        date: isoDate.optional(),
        description: shortText(240).optional(),
      }),
    )
    .max(5000),
});

export const AssistantQuestion = z.object({ question: z.string().trim().min(2).max(500) });

export const InviteInput = z.object({ email: z.string().trim().toLowerCase().email().max(254), note: optionalText(200) });

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

export interface BusinessDto {
  id: string;
  name: string;
  type: BusinessType;
  activities: string[];
  vatRegistered: boolean;
  vatNumber: string | null;
  taxRegion: "england_wales_ni" | "scotland";
  financialYearStartMonth: number;
  financialYearStartDay: number;
  invoicePrefix: string;
  nextInvoiceNumber: number;
  defaultPaymentTermsDays: number;
  address: string | null;
  companyNumber: string | null;
  role: "owner" | "editor" | "viewer";
}

export interface MeDto {
  profile: { id: string; email: string | null; fullName: string };
  businesses: BusinessDto[];
  isAdmin: boolean;
}

export interface TransactionDto {
  id: string;
  kind: "income" | "expense";
  date: string;
  description: string;
  category: string;
  amount: number;
  netAmount: number | null;
  vatAmount: number | null;
  vatRate: number | null;
  allowable: boolean;
  businessUsePercent: number;
  paymentMethod: string | null;
  source: string | null;
  notes: string | null;
  contactId: string | null;
  vehicleId: string | null;
  documentId: string | null;
  invoiceId: string | null;
  taxYear: string;
  excludedFromTotals: boolean;
  exclusionReason: string | null;
  createdAt: string;
}

export interface DuplicateWarning {
  error: "possible_duplicate";
  message: string;
  matches: Pick<TransactionDto, "id" | "date" | "description" | "amount" | "kind">[];
}

export interface InvoiceLineDto extends InvoiceLineInput {
  net: number;
  vat: number;
  gross: number;
}

export interface InvoiceDto {
  id: string;
  invoiceNumber: string;
  clientId: string | null;
  customerName: string | null;
  customerEmail: string | null;
  customerAddress: string | null;
  issueDate: string;
  dueDate: string;
  lineItems: InvoiceLineDto[];
  subtotal: number;
  discount: number;
  vatAmount: number;
  total: number;
  amountPaid: number;
  status: "draft" | "sent" | "paid" | "void";
  displayStatus: "draft" | "sent" | "paid" | "void" | "overdue" | "part_paid";
  paidAt: string | null;
  notes: string | null;
  duplicatedFromId: string | null;
  incomeTransactionId: string | null;
}

export interface ContactDto {
  id: string;
  name: string;
  kind: "customer" | "supplier" | "both";
  email: string | null;
  phone: string | null;
  address: string | null;
  vatNumber: string | null;
  notes: string | null;
  archived: boolean;
}

export interface VehicleDto {
  id: string;
  name: string;
  type: VehicleType;
  registration: string | null;
  claimMethod: "simplified_mileage" | "actual_costs" | "undecided";
  businessUsePercent: number;
  active: boolean;
  notes: string | null;
}

export interface JourneyDto {
  id: string;
  date: string;
  purpose: string;
  miles: number;
  vehicleId: string | null;
  isBusiness: boolean;
  startLocation: string | null;
  endLocation: string | null;
  odometerStart: number | null;
  odometerEnd: number | null;
  notes: string | null;
  taxYear: string;
}

export interface MileageClaimLine {
  vehicleId: string | null;
  vehicleName: string;
  vehicleType: VehicleType | "unspecified";
  businessMiles: number;
  claimable: boolean;
  estimatedClaim: number;
  method: string;
  explanation: string;
}

export interface MileageSummaryDto {
  taxYear: string;
  businessMiles: number;
  privateMiles: number;
  estimatedClaim: number;
  lines: MileageClaimLine[];
  notes: string[];
  rulesVerifiedAt: string;
}

export interface DocumentExtraction {
  method: "pdf_text" | "ocr" | "pdf_ocr" | "none";
  confidence: number;
  supplier: string | null;
  date: string | null;
  invoiceNumber: string | null;
  gross: number | null;
  net: number | null;
  vat: number | null;
  vatRate: number | null;
  currency: string;
  description: string | null;
  lineItems: { description: string; amount: number }[];
  suggestedCategory: string | null;
  warnings: string[];
  text: string;
  /** Present for delivery platform statements. */
  platform?: PlatformStatementSuggestion;
}

export interface PlatformStatementSuggestion {
  platform: "uber_eats" | "deliveroo" | "just_eat" | "other";
  periodStart: string | null;
  periodEnd: string | null;
  grossEarnings: number | null;
  tips: number | null;
  bonuses: number | null;
  fees: number | null;
  adjustments: number | null;
  payout: number | null;
  warnings: string[];
}

export interface DocumentDto {
  id: string;
  kind: DocumentKind;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  status: "uploaded" | "needs_review" | "confirmed" | "failed" | "discarded";
  extraction: DocumentExtraction | null;
  extractionError: string | null;
  transactionId: string | null;
  vehicleId: string | null;
  createdAt: string;
  duplicateOf?: string | null;
}

export interface ImportRowDto {
  id: string;
  rowIndex: number;
  date: string | null;
  description: string;
  moneyIn: number | null;
  moneyOut: number | null;
  balance: number | null;
  confidence: number | null;
  suggestedCategory: string | null;
  duplicateOfTransactionId: string | null;
  duplicateReason: string | null;
  decision: "pending" | "import" | "skip";
  kind: "income" | "expense" | null;
  category: string | null;
  allowable: boolean | null;
  transactionId: string | null;
  issues: string[];
}

export interface ImportBatchDto {
  id: string;
  documentId: string | null;
  sourceType: "csv" | "xlsx" | "pdf";
  status: "review" | "imported" | "discarded";
  rowCount: number;
  openingBalance: number | null;
  closingBalance: number | null;
  balanceCheck: { ok: boolean; message: string } | null;
  warnings: string[];
  createdAt: string;
  rows?: ImportRowDto[];
}

export interface PlatformEarningDto {
  id: string;
  platform: string;
  platformName: string | null;
  periodStart: string;
  periodEnd: string;
  grossEarnings: number;
  tips: number;
  bonuses: number;
  fees: number;
  adjustments: number;
  refundsDeductions: number;
  payout: number;
  payoutDate: string | null;
  expectedPayout: number;
  payoutDifference: number;
  taxYear: string;
  reconciledTransactionId: string | null;
  notes: string | null;
}

export interface ReportLine {
  label: string;
  amount: number;
  group?: string;
}

export interface ProfitAndLossDto {
  from: string;
  to: string;
  income: ReportLine[];
  totalIncome: number;
  expenses: ReportLine[];
  totalAllowableExpenses: number;
  disallowedExpenses: number;
  mileageClaimEstimate: number;
  netProfit: number;
  basis: string;
  notes: string[];
}

export interface CashFlowDto {
  from: string;
  to: string;
  months: { month: string; moneyIn: number; moneyOut: number; net: number }[];
  totalIn: number;
  totalOut: number;
  net: number;
  notes: string[];
}

export interface TaxSummaryDto {
  taxYear: string;
  periodStart: string;
  periodEnd: string;
  businessType: BusinessType;
  turnover: number;
  allowableExpenses: number;
  expensesByGroup: ReportLine[];
  mileage: MileageSummaryDto;
  netProfit: number;
  estimate: {
    available: boolean;
    label: string;
    lines: ReportLine[];
    total: number;
    assumptions: string[];
  };
  filingDeadline: string | null;
  disclaimer: string;
}

export interface AssistantAnswerDto {
  answer: string;
  figures: { label: string; amount: number; status: "confirmed" | "estimate" }[];
  period: { from: string; to: string; label: string } | null;
  dataNotes: string[];
  intent: string;
  supported: boolean;
  suggestions: string[];
}

export interface DashboardDto {
  taxYear: string;
  periodStart: string;
  periodEnd: string;
  income: number;
  expenses: number;
  profit: number;
  mileageMiles: number;
  mileageClaimEstimate: number;
  outstandingInvoices: { count: number; total: number; overdueCount: number; overdueTotal: number };
  platform: { gross: number; tips: number; fees: number; payouts: number } | null;
  pendingReview: { documents: number; importRows: number };
  vatThreshold: { rolling12MonthTurnover: number; threshold: number; percent: number };
  filingDeadline: string | null;
  recent: TransactionDto[];
  businessType: BusinessType;
}
