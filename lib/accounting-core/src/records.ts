/**
 * Plain record types for the rows the accounting engine reads. They match the
 * database columns (camelCase) as the old API server's drizzle schema typed
 * them (generated from it in stage 11, before lib/db was removed). Money columns
 * are pence (integers) unless named otherwise; dates are ISO date strings and
 * timestamps are Date objects.
 */

export type Transaction = {
  date: string;
  id: string;
  createdAt: Date;
  businessId: string;
  kind: string;
  source: string | null;
  description: string;
  amount: string;
  category: string;
  allowable: boolean;
  taxYear: string;
  receiptUrl: string | null;
  netAmount: string | null;
  vatAmount: string | null;
  vatRate: string | null;
  paymentMethod: string | null;
  contactId: string | null;
  documentId: string | null;
  vehicleId: string | null;
  invoiceId: string | null;
  recurringRuleId: string | null;
  importRowId: string | null;
  businessUsePercent: number;
  notes: string | null;
  clientRef: string | null;
  excludedFromTotals: boolean;
  exclusionReason: string | null;
  platformEarningId: string | null;
  createdBy: string | null;
  updatedAt: Date | null;
  deletedAt: Date | null;
};

export type Mileage = {
  date: string;
  id: string;
  createdAt: Date | null;
  businessId: string;
  taxYear: string;
  vehicleId: string | null;
  notes: string | null;
  clientRef: string | null;
  deletedAt: Date | null;
  purpose: string;
  miles: string;
  rateUsed: string;
  amountClaimed: string;
  isBusiness: boolean;
  startLocation: string | null;
  endLocation: string | null;
  odometerStart: string | null;
  odometerEnd: string | null;
};

export type Business = {
  id: string;
  name: string;
  accountingBasis: string;
  createdAt: Date;
  ownerId: string | null;
  type: string;
  vatRegistered: boolean;
  vatNumber: string | null;
  activities: unknown;
  currency: string;
  taxRegion: string;
  financialYearStartMonth: number;
  financialYearStartDay: number;
  invoicePrefix: string;
  nextInvoiceNumber: number;
  defaultPaymentTermsDays: number;
  address: string | null;
  companyNumber: string | null;
  isDemo: boolean;
};

export type Invoice = {
  id: string;
  createdAt: Date | null;
  currency: string;
  businessId: string;
  vatAmount: string;
  notes: string | null;
  updatedAt: Date | null;
  clientId: string | null;
  invoiceNumber: string;
  issueDate: string;
  dueDate: string;
  lineItems: unknown;
  subtotal: string;
  total: string;
  status: string;
  discount: string;
  amountPaid: string;
  paidAt: string | null;
  customerName: string | null;
  customerEmail: string | null;
  customerAddress: string | null;
  duplicatedFromId: string | null;
  incomeTransactionId: string | null;
};

export type Vehicle = {
  id: string;
  name: string;
  createdAt: Date;
  type: string;
  businessId: string;
  businessUsePercent: number;
  notes: string | null;
  registration: string | null;
  claimMethod: string;
  active: boolean;
};

export type DocumentRecord = {
  id: string;
  createdAt: Date;
  businessId: string;
  kind: string;
  vehicleId: string | null;
  deletedAt: Date | null;
  status: string;
  uploadedBy: string | null;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  storageKey: string;
  encrypted: boolean;
  extraction: unknown;
  extractionError: string | null;
  transactionId: string | null;
};

export type PlatformEarning = {
  id: string;
  createdAt: Date;
  businessId: string;
  taxYear: string;
  documentId: string | null;
  notes: string | null;
  clientRef: string | null;
  deletedAt: Date | null;
  platform: string;
  platformName: string | null;
  periodStart: string;
  periodEnd: string;
  grossEarnings: string;
  tips: string;
  bonuses: string;
  fees: string;
  adjustments: string;
  refundsDeductions: string;
  payout: string;
  payoutDate: string | null;
  reconciledTransactionId: string | null;
};

export type Contact = {
  id: string;
  name: string;
  createdAt: Date | null;
  email: string | null;
  vatNumber: string | null;
  address: string | null;
  businessId: string;
  kind: string;
  phone: string | null;
  notes: string | null;
  archived: boolean;
};

export type ImportBatch = {
  id: string;
  createdAt: Date;
  businessId: string;
  documentId: string | null;
  sourceType: string;
  status: string;
  rowCount: number;
  openingBalance: string | null;
  closingBalance: string | null;
  balanceCheck: unknown;
  warnings: unknown;
  createdBy: string | null;
  importedAt: Date | null;
};

export type ImportRow = {
  date: string | null;
  id: string;
  businessId: string;
  kind: string | null;
  raw: unknown;
  batchId: string;
  rowIndex: number;
  description: string;
  moneyIn: string | null;
  moneyOut: string | null;
  balance: string | null;
  confidence: string | null;
  suggestedCategory: string | null;
  duplicateOfTransactionId: string | null;
  duplicateReason: string | null;
  decision: string;
  category: string | null;
  allowable: boolean | null;
  transactionId: string | null;
  issues: unknown;
};

