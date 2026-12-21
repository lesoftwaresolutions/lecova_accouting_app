import type {
  BusinessDto,
  ContactDto,
  DocumentDto,
  DocumentExtraction,
  ImportBatchDto,
  ImportRowDto,
  InvoiceDto,
  InvoiceLineDto,
  JourneyDto,
  PlatformEarningDto,
  TransactionDto,
  VehicleDto,
} from "@workspace/contracts";
import type {
  Business,
  DocumentRecord,
  Invoice,
  Mileage,
  PlatformEarning,
  Transaction,
  Vehicle,
  clientsTable,
  importBatchesTable,
  importRowsTable,
} from "@workspace/db";
import { dbToPounds, dbToPoundsOrNull, penceToPounds, toPence } from "./money";
import { todayISO } from "./periods";

export function businessDto(b: Business, role: string): BusinessDto {
  return {
    id: b.id,
    name: b.name,
    type: b.type as BusinessDto["type"],
    activities: Array.isArray(b.activities) ? (b.activities as string[]) : [],
    vatRegistered: b.vatRegistered,
    vatNumber: b.vatNumber,
    taxRegion: b.taxRegion as BusinessDto["taxRegion"],
    financialYearStartMonth: b.financialYearStartMonth,
    financialYearStartDay: b.financialYearStartDay,
    invoicePrefix: b.invoicePrefix,
    nextInvoiceNumber: b.nextInvoiceNumber,
    defaultPaymentTermsDays: b.defaultPaymentTermsDays,
    address: b.address,
    companyNumber: b.companyNumber,
    role: role as BusinessDto["role"],
  };
}

export function transactionDto(t: Transaction): TransactionDto {
  return {
    id: t.id,
    kind: t.kind as TransactionDto["kind"],
    date: t.date,
    description: t.description,
    category: t.category,
    amount: dbToPounds(t.amount),
    netAmount: dbToPoundsOrNull(t.netAmount),
    vatAmount: dbToPoundsOrNull(t.vatAmount),
    vatRate: t.vatRate === null ? null : Number(t.vatRate),
    allowable: t.allowable,
    businessUsePercent: t.businessUsePercent,
    paymentMethod: t.paymentMethod,
    source: t.source,
    notes: t.notes,
    contactId: t.contactId,
    vehicleId: t.vehicleId,
    documentId: t.documentId,
    invoiceId: t.invoiceId,
    taxYear: t.taxYear,
    excludedFromTotals: t.excludedFromTotals,
    exclusionReason: t.exclusionReason,
    createdAt: t.createdAt.toISOString(),
  };
}

export function contactDto(c: typeof clientsTable.$inferSelect): ContactDto {
  return {
    id: c.id,
    name: c.name,
    kind: c.kind as ContactDto["kind"],
    email: c.email,
    phone: c.phone,
    address: c.address,
    vatNumber: c.vatNumber,
    notes: c.notes,
    archived: c.archived,
  };
}

export function invoiceDto(i: Invoice, today = todayISO()): InvoiceDto {
  const totalPence = toPence(i.total);
  const paidPence = toPence(i.amountPaid);
  const status = i.status as InvoiceDto["status"];
  let displayStatus: InvoiceDto["displayStatus"] = status;
  if (status === "sent" || status === "draft") {
    if (paidPence > 0 && paidPence < totalPence) displayStatus = "part_paid";
    else if (status === "sent" && i.dueDate < today) displayStatus = "overdue";
  }
  if (status === "sent" && paidPence > 0 && paidPence < totalPence && i.dueDate < today) displayStatus = "overdue";
  return {
    id: i.id,
    invoiceNumber: i.invoiceNumber,
    clientId: i.clientId,
    customerName: i.customerName,
    customerEmail: i.customerEmail,
    customerAddress: i.customerAddress,
    issueDate: i.issueDate,
    dueDate: i.dueDate,
    lineItems: (Array.isArray(i.lineItems) ? i.lineItems : []) as InvoiceLineDto[],
    subtotal: dbToPounds(i.subtotal),
    discount: dbToPounds(i.discount),
    vatAmount: dbToPounds(i.vatAmount),
    total: penceToPounds(totalPence),
    amountPaid: penceToPounds(paidPence),
    status,
    displayStatus,
    paidAt: i.paidAt,
    notes: i.notes,
    duplicatedFromId: i.duplicatedFromId,
    incomeTransactionId: i.incomeTransactionId,
  };
}

export function vehicleDto(v: Vehicle): VehicleDto {
  return {
    id: v.id,
    name: v.name,
    type: v.type as VehicleDto["type"],
    registration: v.registration,
    claimMethod: v.claimMethod as VehicleDto["claimMethod"],
    businessUsePercent: v.businessUsePercent,
    active: v.active,
    notes: v.notes,
  };
}

export function journeyDto(m: Mileage): JourneyDto {
  return {
    id: m.id,
    date: m.date,
    purpose: m.purpose,
    miles: Number(m.miles),
    vehicleId: m.vehicleId,
    isBusiness: m.isBusiness,
    startLocation: m.startLocation,
    endLocation: m.endLocation,
    odometerStart: m.odometerStart === null ? null : Number(m.odometerStart),
    odometerEnd: m.odometerEnd === null ? null : Number(m.odometerEnd),
    notes: m.notes,
    taxYear: m.taxYear,
  };
}

/** Expected payout = gross + tips + bonuses + adjustments - fees - refunds/deductions. */
export function expectedPayoutPence(p: PlatformEarning): number {
  return (
    toPence(p.grossEarnings) +
    toPence(p.tips) +
    toPence(p.bonuses) +
    toPence(p.adjustments) -
    toPence(p.fees) -
    toPence(p.refundsDeductions)
  );
}

export function platformDto(p: PlatformEarning): PlatformEarningDto {
  const expected = expectedPayoutPence(p);
  return {
    id: p.id,
    platform: p.platform,
    platformName: p.platformName,
    periodStart: p.periodStart,
    periodEnd: p.periodEnd,
    grossEarnings: dbToPounds(p.grossEarnings),
    tips: dbToPounds(p.tips),
    bonuses: dbToPounds(p.bonuses),
    fees: dbToPounds(p.fees),
    adjustments: dbToPounds(p.adjustments),
    refundsDeductions: dbToPounds(p.refundsDeductions),
    payout: dbToPounds(p.payout),
    payoutDate: p.payoutDate,
    expectedPayout: penceToPounds(expected),
    payoutDifference: penceToPounds(toPence(p.payout) - expected),
    taxYear: p.taxYear,
    reconciledTransactionId: p.reconciledTransactionId,
    notes: p.notes,
  };
}

export function documentDto(d: DocumentRecord): DocumentDto {
  return {
    id: d.id,
    kind: d.kind as DocumentDto["kind"],
    filename: d.filename,
    mimeType: d.mimeType,
    sizeBytes: d.sizeBytes,
    status: d.status as DocumentDto["status"],
    extraction: (d.extraction as DocumentExtraction | null) ?? null,
    extractionError: d.extractionError,
    transactionId: d.transactionId,
    vehicleId: d.vehicleId,
    createdAt: d.createdAt.toISOString(),
  };
}

export function importRowDto(r: typeof importRowsTable.$inferSelect): ImportRowDto {
  return {
    id: r.id,
    rowIndex: r.rowIndex,
    date: r.date,
    description: r.description,
    moneyIn: dbToPoundsOrNull(r.moneyIn),
    moneyOut: dbToPoundsOrNull(r.moneyOut),
    balance: dbToPoundsOrNull(r.balance),
    confidence: r.confidence === null ? null : Number(r.confidence),
    suggestedCategory: r.suggestedCategory,
    duplicateOfTransactionId: r.duplicateOfTransactionId,
    duplicateReason: r.duplicateReason,
    decision: r.decision as ImportRowDto["decision"],
    kind: r.kind as ImportRowDto["kind"],
    category: r.category,
    allowable: r.allowable,
    transactionId: r.transactionId,
    issues: Array.isArray(r.issues) ? (r.issues as string[]) : [],
  };
}

export function importBatchDto(
  b: typeof importBatchesTable.$inferSelect,
  rows?: (typeof importRowsTable.$inferSelect)[],
): ImportBatchDto {
  return {
    id: b.id,
    documentId: b.documentId,
    sourceType: b.sourceType as ImportBatchDto["sourceType"],
    status: b.status as ImportBatchDto["status"],
    rowCount: b.rowCount,
    openingBalance: dbToPoundsOrNull(b.openingBalance),
    closingBalance: dbToPoundsOrNull(b.closingBalance),
    balanceCheck: (b.balanceCheck as ImportBatchDto["balanceCheck"]) ?? null,
    warnings: Array.isArray(b.warnings) ? (b.warnings as string[]) : [],
    createdAt: b.createdAt.toISOString(),
    rows: rows?.map(importRowDto),
  };
}
