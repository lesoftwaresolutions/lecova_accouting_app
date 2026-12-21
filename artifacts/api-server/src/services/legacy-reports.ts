/**
 * Response shapes for the original LECOVA endpoints (/dashboard and
 * /self-assessment/:taxYear), built from the shared ledger figures. Pure: used
 * by the API server and by the Supabase "reports" Edge Function.
 */
import { GetDashboardResponse, GetSelfAssessmentResponse } from "@workspace/api-zod";
import type { DashboardDto, TaxSummaryDto } from "@workspace/contracts";
import type { Business } from "@workspace/db";
import { daysBetween, todayISO } from "../lib/periods";

export function legacyDashboard(d: DashboardDto, today = todayISO()) {
  return GetDashboardResponse.parse({
    taxYear: d.taxYear,
    turnover: d.income,
    expenses: d.expenses + d.mileageClaimEstimate,
    profit: d.profit,
    deadlineDays: d.filingDeadline ? Math.max(0, daysBetween(today, d.filingDeadline)) : 0,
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
  });
}

export function legacySelfAssessment(business: Business, s: TaxSummaryDto) {
  const fmt = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
  const totalExpenses = s.allowableExpenses + (business.type === "limited_company" ? 0 : s.mileage.estimatedClaim);
  const expenseBreakdown = [...s.expensesByGroup.map((l) => ({ category: l.label, amount: l.amount }))];
  if (business.type !== "limited_company" && s.mileage.estimatedClaim > 0) {
    expenseBreakdown.push({ category: "Car, van and travel expenses (simplified mileage, estimate)", amount: s.mileage.estimatedClaim });
  }
  return GetSelfAssessmentResponse.parse({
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
  });
}
