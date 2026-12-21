/**
 * The columns and rows of every LECOVA export (CSV and Excel). Shared by the
 * API server and the "exports" Edge Function, so both produce the same files.
 * Inputs are rows in the API server's shape (see lib/dto).
 */
import type { ProfitAndLossDto } from "@workspace/contracts";
import type { Invoice, Mileage, PlatformEarning, Transaction, Vehicle } from "@workspace/db";
import { importBatchDto, invoiceDto, platformDto, transactionDto } from "../lib/dto";
import type { Sheet } from "../lib/tabular";

export const EXPORT_DATASETS = ["transactions", "mileage", "invoices", "platform-earnings", "profit-and-loss"] as const;
export type ExportDataset = (typeof EXPORT_DATASETS)[number];
export const UNKNOWN_EXPORT = "Unknown export. Use transactions, mileage, invoices, platform-earnings or profit-and-loss.";

export function transactionsSheet(rows: Transaction[]): Sheet {
  return {
    name: "Transactions",
    columns: [
      { header: "Date", key: "date", width: 12 },
      { header: "Type", key: "kind", width: 9 },
      { header: "Description", key: "description", width: 36 },
      { header: "Category", key: "category", width: 28 },
      { header: "Gross (£)", key: "amount", money: true },
      { header: "VAT (£)", key: "vatAmount", money: true },
      { header: "Net (£)", key: "netAmount", money: true },
      { header: "Allowable", key: "allowable", width: 10 },
      { header: "Business use %", key: "businessUsePercent", width: 14 },
      { header: "Payment method", key: "paymentMethod" },
      { header: "Excluded from totals", key: "excluded", width: 20 },
      { header: "Tax year", key: "taxYear", width: 10 },
      { header: "Notes", key: "notes", width: 30 },
      { header: "LECOVA id", key: "id", width: 38 },
    ],
    rows: rows.map(transactionDto).map((t) => ({
      ...t,
      allowable: t.kind === "expense" ? (t.allowable ? "Yes" : "No") : "",
      excluded: t.excludedFromTotals ? `Yes (${t.exclusionReason})` : "",
    })),
  };
}

export function mileageSheet(rows: Mileage[], vehicles: Vehicle[]): Sheet {
  const byId = new Map(vehicles.map((v) => [v.id, v]));
  return {
    name: "Mileage log",
    columns: [
      { header: "Date", key: "date", width: 12 },
      { header: "Vehicle", key: "vehicle", width: 20 },
      { header: "Vehicle type", key: "type", width: 14 },
      { header: "Purpose", key: "purpose", width: 34 },
      { header: "From", key: "startLocation", width: 20 },
      { header: "To", key: "endLocation", width: 20 },
      { header: "Odometer start", key: "odometerStart" },
      { header: "Odometer end", key: "odometerEnd" },
      { header: "Miles", key: "miles", width: 10 },
      { header: "Business", key: "business", width: 10 },
      { header: "Tax year", key: "taxYear", width: 10 },
    ],
    rows: rows.map((m) => ({
      date: m.date,
      vehicle: m.vehicleId ? byId.get(m.vehicleId)?.name : "",
      type: m.vehicleId ? byId.get(m.vehicleId)?.type : "",
      purpose: m.purpose,
      startLocation: m.startLocation,
      endLocation: m.endLocation,
      odometerStart: m.odometerStart === null ? null : Number(m.odometerStart),
      odometerEnd: m.odometerEnd === null ? null : Number(m.odometerEnd),
      miles: Number(m.miles),
      business: m.isBusiness ? "Yes" : "No",
      taxYear: m.taxYear,
    })),
  };
}

export function invoicesSheet(rows: Invoice[]): Sheet {
  return {
    name: "Invoices",
    columns: [
      { header: "Invoice number", key: "invoiceNumber" },
      { header: "Customer", key: "customerName", width: 28 },
      { header: "Issue date", key: "issueDate", width: 12 },
      { header: "Due date", key: "dueDate", width: 12 },
      { header: "Status", key: "displayStatus", width: 12 },
      { header: "Subtotal (£)", key: "subtotal", money: true },
      { header: "Discount (£)", key: "discount", money: true },
      { header: "VAT (£)", key: "vatAmount", money: true },
      { header: "Total (£)", key: "total", money: true },
      { header: "Paid (£)", key: "amountPaid", money: true },
    ],
    rows: rows.map((i) => invoiceDto(i)) as never,
  };
}

export function platformSheet(rows: PlatformEarning[]): Sheet {
  return {
    name: "Platform earnings",
    columns: [
      { header: "Platform", key: "platform" },
      { header: "Period start", key: "periodStart", width: 12 },
      { header: "Period end", key: "periodEnd", width: 12 },
      { header: "Gross earnings (£)", key: "grossEarnings", money: true },
      { header: "Tips (£)", key: "tips", money: true },
      { header: "Bonuses (£)", key: "bonuses", money: true },
      { header: "Fees (£)", key: "fees", money: true },
      { header: "Adjustments (£)", key: "adjustments", money: true },
      { header: "Refunds/deductions (£)", key: "refundsDeductions", money: true },
      { header: "Payout (£)", key: "payout", money: true },
      { header: "Payout date", key: "payoutDate", width: 12 },
      { header: "Matched to bank deposit", key: "matched" },
    ],
    rows: rows.map(platformDto).map((p) => ({ ...p, matched: p.reconciledTransactionId ? "Yes" : "No" })),
  };
}

export function profitAndLossSheet(pnl: ProfitAndLossDto): Sheet {
  const lines = [
    ...pnl.income.map((l) => ({ section: "Income", label: l.label, amount: l.amount })),
    { section: "Income", label: "Total income", amount: pnl.totalIncome },
    ...pnl.expenses.map((l) => ({ section: "Allowable expenses", label: l.label, amount: l.amount })),
    { section: "Allowable expenses", label: "Total allowable expenses", amount: pnl.totalAllowableExpenses },
    { section: "Estimate", label: "Simplified mileage claim (estimate)", amount: pnl.mileageClaimEstimate },
    { section: "Result", label: "Net profit (estimate)", amount: pnl.netProfit },
    { section: "Memo", label: "Recorded but not allowable", amount: pnl.disallowedExpenses },
    ...pnl.notes.map((n) => ({ section: "Note", label: n, amount: null })),
  ];
  return {
    name: "Profit and loss",
    columns: [
      { header: "Section", key: "section", width: 20 },
      { header: "Line", key: "label", width: 60 },
      { header: "Amount (£)", key: "amount", money: true },
    ],
    rows: lines,
  };
}

/** The rows read from one bank statement (useful as a PDF-to-spreadsheet conversion). */
export function statementSheet(batch: Parameters<typeof importBatchDto>[0], rows: NonNullable<Parameters<typeof importBatchDto>[1]>): Sheet {
  return {
    name: "Statement",
    columns: [
      { header: "Date", key: "date", width: 12 },
      { header: "Description", key: "description", width: 44 },
      { header: "Money in (£)", key: "moneyIn", money: true },
      { header: "Money out (£)", key: "moneyOut", money: true },
      { header: "Balance (£)", key: "balance", money: true },
      { header: "Confidence", key: "confidence", width: 11 },
      { header: "Issues", key: "issues", width: 40 },
    ],
    rows: importBatchDto(batch, rows).rows!.map((r) => ({ ...r, issues: r.issues.join("; ") })),
  };
}
