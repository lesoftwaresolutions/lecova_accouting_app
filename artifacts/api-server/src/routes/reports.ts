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
import { badRequest, queryDate, queryString } from "../lib/http";
import { currentTaxYear, isTaxYear, periodForBusiness, taxYearRange, todayISO } from "../lib/periods";
import { toCsv, toXlsx, type Sheet } from "../lib/tabular";
import { ctxOf, requireBusiness } from "../middlewares/auth";
import { cashFlow, dashboard, profitAndLoss, taxSummary } from "../services/ledger";
import { UNKNOWN_EXPORT, invoicesSheet, mileageSheet, platformSheet, profitAndLossSheet, transactionsSheet } from "../services/export-sheets";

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
    sheets = [transactionsSheet(rows)];
  } else if (dataset === "mileage") {
    const [rows, vehicles] = await Promise.all([
      db
        .select()
        .from(mileageLogsTable)
        .where(and(eq(mileageLogsTable.businessId, business.id), gte(mileageLogsTable.date, r.from), lte(mileageLogsTable.date, r.to), isNull(mileageLogsTable.deletedAt)))
        .orderBy(asc(mileageLogsTable.date)),
      db.select().from(vehiclesTable).where(eq(vehiclesTable.businessId, business.id)),
    ]);
    sheets = [mileageSheet(rows, vehicles)];
  } else if (dataset === "invoices") {
    const rows = await db
      .select()
      .from(invoicesTable)
      .where(and(eq(invoicesTable.businessId, business.id), gte(invoicesTable.issueDate, r.from), lte(invoicesTable.issueDate, r.to)))
      .orderBy(asc(invoicesTable.issueDate));
    sheets = [invoicesSheet(rows)];
  } else if (dataset === "platform-earnings") {
    const rows = await db
      .select()
      .from(platformEarningsTable)
      .where(and(eq(platformEarningsTable.businessId, business.id), gte(platformEarningsTable.periodEnd, r.from), lte(platformEarningsTable.periodEnd, r.to), isNull(platformEarningsTable.deletedAt)))
      .orderBy(desc(platformEarningsTable.periodEnd));
    sheets = [platformSheet(rows)];
  } else if (dataset === "profit-and-loss") {
    sheets = [profitAndLossSheet(await profitAndLoss(business, r.from, r.to))];
  } else {
    throw badRequest(UNKNOWN_EXPORT);
  }
  await audit(req, "export.download", "export", dataset, { format, from: r.from, to: r.to });
  await send(res, format, `lecova-${dataset}-${stamp}`, sheets);
});

export default router;
