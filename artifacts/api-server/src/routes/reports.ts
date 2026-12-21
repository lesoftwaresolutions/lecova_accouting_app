import { Router, type IRouter, type Response } from "express";
import { and, asc, desc, eq, gte, isNull, lte } from "drizzle-orm";
import {
  db,
  invoicesTable,
  mileageLogsTable,
  platformEarningsTable,
  transactionsTable,
  vehiclesTable,
} from "@workspace/db";
import { audit } from "../lib/audit";
import { invoiceDto, platformDto, transactionDto } from "../lib/dto";
import { badRequest, queryDate, queryString } from "../lib/http";
import { currentTaxYear, isTaxYear, periodForBusiness, taxYearRange, todayISO } from "../lib/periods";
import { toCsv, toXlsx, type Sheet } from "../lib/tabular";
import { ctxOf, requireBusiness } from "../middlewares/auth";
import { cashFlow, dashboard, profitAndLoss, taxSummary } from "../services/ledger";

const router: IRouter = Router();

function range(req: Parameters<typeof queryDate>[0], business: Parameters<typeof periodForBusiness>[0]) {
  const taxYear = queryString(req, "taxYear");
  if (taxYear) {
    if (!isTaxYear(taxYear)) throw badRequest("taxYear must look like 2025-26");
    return taxYearRange(taxYear);
  }
  const def = periodForBusiness(business, todayISO());
  const from = queryDate(req, "from") ?? def.from;
  const to = queryDate(req, "to") ?? def.to;
  if (to < from) throw badRequest("'to' must be on or after 'from'");
  return { from, to };
}

router.get("/dashboard/summary", requireBusiness("read"), async (req, res) => {
  res.json(await dashboard(ctxOf(req).business));
});

router.get("/reports/profit-and-loss", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const r = range(req, business);
  res.json(await profitAndLoss(business, r.from, r.to));
});

router.get("/reports/cash-flow", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const r = range(req, business);
  res.json(await cashFlow(business, r.from, r.to));
});

router.get("/reports/tax-summary", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const taxYear = queryString(req, "taxYear") ?? currentTaxYear();
  if (!isTaxYear(taxYear)) throw badRequest("taxYear must look like 2025-26");
  res.json(await taxSummary(business, taxYear));
});

// --- Exports -----------------------------------------------------------------

async function send(res: Response, format: string, filename: string, sheets: Sheet[]) {
  res.setHeader("Cache-Control", "private, no-store");
  if (format === "xlsx") {
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}.xlsx"`);
    res.send(await toXlsx(sheets));
    return;
  }
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}.csv"`);
  res.send(toCsv(sheets[0]));
}

router.get("/exports/:dataset", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const format = queryString(req, "format") === "xlsx" ? "xlsx" : "csv";
  const r = range(req, business);
  const dataset = req.params.dataset;
  const stamp = `${r.from}_to_${r.to}`;
  let sheets: Sheet[];
  if (dataset === "transactions") {
    const rows = await db
      .select()
      .from(transactionsTable)
      .where(and(eq(transactionsTable.businessId, business.id), gte(transactionsTable.date, r.from), lte(transactionsTable.date, r.to), isNull(transactionsTable.deletedAt)))
      .orderBy(asc(transactionsTable.date));
    sheets = [
      {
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
      },
    ];
  } else if (dataset === "mileage") {
    const [rows, vehicles] = await Promise.all([
      db
        .select()
        .from(mileageLogsTable)
        .where(and(eq(mileageLogsTable.businessId, business.id), gte(mileageLogsTable.date, r.from), lte(mileageLogsTable.date, r.to), isNull(mileageLogsTable.deletedAt)))
        .orderBy(asc(mileageLogsTable.date)),
      db.select().from(vehiclesTable).where(eq(vehiclesTable.businessId, business.id)),
    ]);
    const byId = new Map(vehicles.map((v) => [v.id, v]));
    sheets = [
      {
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
      },
    ];
  } else if (dataset === "invoices") {
    const rows = await db
      .select()
      .from(invoicesTable)
      .where(and(eq(invoicesTable.businessId, business.id), gte(invoicesTable.issueDate, r.from), lte(invoicesTable.issueDate, r.to)))
      .orderBy(asc(invoicesTable.issueDate));
    sheets = [
      {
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
      },
    ];
  } else if (dataset === "platform-earnings") {
    const rows = await db
      .select()
      .from(platformEarningsTable)
      .where(and(eq(platformEarningsTable.businessId, business.id), gte(platformEarningsTable.periodEnd, r.from), lte(platformEarningsTable.periodEnd, r.to), isNull(platformEarningsTable.deletedAt)))
      .orderBy(desc(platformEarningsTable.periodEnd));
    sheets = [
      {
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
      },
    ];
  } else if (dataset === "profit-and-loss") {
    const pnl = await profitAndLoss(business, r.from, r.to);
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
    sheets = [
      {
        name: "Profit and loss",
        columns: [
          { header: "Section", key: "section", width: 20 },
          { header: "Line", key: "label", width: 60 },
          { header: "Amount (£)", key: "amount", money: true },
        ],
        rows: lines,
      },
    ];
  } else {
    throw badRequest("Unknown export. Use transactions, mileage, invoices, platform-earnings or profit-and-loss.");
  }
  await audit(req, "export.download", "export", dataset, { format, from: r.from, to: r.to });
  await send(res, format, `lecova-${dataset}-${stamp}`, sheets);
});

export default router;
