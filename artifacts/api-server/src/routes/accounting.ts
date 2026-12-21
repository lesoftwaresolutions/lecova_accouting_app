/**
 * Original LECOVA endpoints, kept for compatibility with the generated client
 * (lib/api-spec/openapi.yaml). Response shapes are unchanged, but every
 * endpoint is now scoped to the signed-in user's business. The previous
 * behaviour (one shared demo business for every caller, auto-seeded) has been
 * removed; existing demo rows are left in the database untouched.
 */
import { Router, type IRouter } from "express";
import { and, desc, eq, gte, isNull, lte } from "drizzle-orm";
import {
  CreateMileageBody,
  GetDashboardResponse,
  GetSelfAssessmentParams,
  GetSelfAssessmentResponse,
  ListMileageQueryParams,
  ListMileageResponse,
} from "@workspace/api-zod";
import { db, mileageLogsTable } from "@workspace/db";
import { audit } from "../lib/audit";
import { badRequest } from "../lib/http";
import { currentTaxYear, daysBetween, isTaxYear, taxYearForDate, taxYearRange, todayISO } from "../lib/periods";
import { ctxOf, requireBusiness } from "../middlewares/auth";
import { dashboard, mileageSummary, taxSummary } from "../services/ledger";

const router: IRouter = Router();

router.get("/dashboard", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const d = await dashboard(business);
  res.json(
    GetDashboardResponse.parse({
      taxYear: d.taxYear,
      turnover: d.income,
      expenses: d.expenses + d.mileageClaimEstimate,
      profit: d.profit,
      deadlineDays: d.filingDeadline ? Math.max(0, daysBetween(todayISO(), d.filingDeadline)) : 0,
      mileageMiles: d.mileageMiles,
      mileageClaim: d.mileageClaimEstimate,
      vatProgress: d.vatThreshold.percent,
      recentActivity: d.recent.slice(0, 5).map((t) => ({
        id: t.id,
        label: t.description,
        detail: t.category,
        date: t.date,
        amount: t.amount,
        kind: t.kind,
      })),
    }),
  );
});

router.get("/mileage", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const parsed = ListMileageQueryParams.safeParse(req.query);
  if (!parsed.success) throw badRequest(parsed.error.message);
  const taxYear = parsed.data.taxYear ?? currentTaxYear();
  if (!isTaxYear(taxYear)) throw badRequest("taxYear must look like 2025-26");
  const r = taxYearRange(taxYear);
  const rows = await db
    .select()
    .from(mileageLogsTable)
    .where(and(eq(mileageLogsTable.businessId, business.id), gte(mileageLogsTable.date, r.from), lte(mileageLogsTable.date, r.to), isNull(mileageLogsTable.deletedAt)))
    .orderBy(desc(mileageLogsTable.date));
  const summary = await mileageSummary(business, taxYear);
  const totalMiles = summary.businessMiles || 1;
  const averageRate = summary.estimatedClaim / totalMiles;
  res.json(
    ListMileageResponse.parse(
      rows.map((m) => ({
        id: m.id,
        date: m.date,
        purpose: m.purpose,
        miles: Number(m.miles),
        // Per-journey figures are an average of the year's estimate; the
        // vehicle-by-vehicle calculation is at /api/mileage/summary.
        rate: Math.round(averageRate * 100) / 100,
        amount: m.isBusiness ? Math.round(Number(m.miles) * averageRate * 100) / 100 : 0,
        taxYear: m.taxYear,
      })),
    ),
  );
});

router.post("/mileage", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const parsed = CreateMileageBody.safeParse(req.body);
  if (!parsed.success) throw badRequest(parsed.error.message);
  if (!(parsed.data.miles > 0 && parsed.data.miles <= 5000)) throw badRequest("Miles must be between 0 and 5,000");
  const taxYear = taxYearForDate(parsed.data.date);
  const [created] = await db
    .insert(mileageLogsTable)
    .values({
      businessId: business.id,
      date: parsed.data.date,
      purpose: parsed.data.purpose,
      miles: String(parsed.data.miles),
      rateUsed: "0",
      amountClaimed: "0",
      taxYear,
    })
    .returning();
  await audit(req, "journey.create", "journey", created.id, { miles: created.miles });
  res.status(201).json({ id: created.id, date: created.date, purpose: created.purpose, miles: Number(created.miles), rate: 0, amount: 0, taxYear });
});

router.get("/self-assessment/:taxYear", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const parsed = GetSelfAssessmentParams.safeParse(req.params);
  if (!parsed.success || !isTaxYear(parsed.data.taxYear)) throw badRequest("taxYear must look like 2025-26");
  const s = await taxSummary(business, parsed.data.taxYear);
  const fmt = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
  const totalExpenses = s.allowableExpenses + (business.type === "limited_company" ? 0 : s.mileage.estimatedClaim);
  const expenseBreakdown = [...s.expensesByGroup.map((l) => ({ category: l.label, amount: l.amount }))];
  if (business.type !== "limited_company" && s.mileage.estimatedClaim > 0) {
    expenseBreakdown.push({ category: "Car, van and travel expenses (simplified mileage, estimate)", amount: s.mileage.estimatedClaim });
  }
  res.json(
    GetSelfAssessmentResponse.parse({
      taxYear: s.taxYear,
      periodStart: fmt(s.periodStart),
      periodEnd: fmt(s.periodEnd),
      turnover: s.turnover,
      totalExpenses,
      profit: s.netProfit,
      expenseBreakdown,
      // Box numbers change between forms and years, so LECOVA labels the
      // figures by heading instead of quoting box numbers it has not verified.
      boxMappings: [
        { box: "Turnover", label: "Your turnover (SA103)", amount: s.turnover },
        { box: "Expenses", label: "Total allowable expenses (SA103)", amount: totalExpenses },
        { box: "Profit", label: "Net profit (SA103)", amount: s.netProfit },
      ],
      disclaimer: s.disclaimer,
    }),
  );
});

export default router;
