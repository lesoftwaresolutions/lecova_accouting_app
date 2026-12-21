/**
 * The shared accounting engine. Web and mobile both read every figure from
 * here, so the rules are applied once and identically.
 *
 * Principles:
 *  - Only confirmed records count. Import rows and documents awaiting review
 *    are never included until the user approves them.
 *  - Income counted once: a bank deposit reconciled to a platform payout is
 *    excluded, because the platform earnings record carries the gross figure.
 *  - Mileage logs are kept separate from deductions: a mileage claim is an
 *    estimate calculated at report time from the tax-year rules.
 */
import { and, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import {
  db,
  documentsTable,
  importRowsTable,
  invoicesTable,
  mileageLogsTable,
  platformEarningsTable,
  transactionsTable,
  vehiclesTable,
  type Business,
  type Mileage,
  type PlatformEarning,
  type Transaction,
  type Vehicle,
} from "@workspace/db";
import type {
  CashFlowDto,
  DashboardDto,
  MileageSummaryDto,
  ProfitAndLossDto,
  ReportLine,
  TaxSummaryDto,
  VehicleType,
} from "@workspace/contracts";
import { MILEAGE_REPLACED_CATEGORIES, categoryGroup } from "../lib/categories";
import { transactionDto } from "../lib/dto";
import { applyPercent, penceToPounds, toPence } from "../lib/money";
import {
  addDays,
  addMonths,
  periodForBusiness,
  selfAssessmentDeadline,
  taxYearForDate,
  taxYearRange,
  todayISO,
} from "../lib/periods";
import {
  RULES_VERIFIED_AT,
  VAT_REGISTRATION_THRESHOLD_PENCE,
  estimateCorporationTax,
  estimateMileageClaims,
  estimateSoleTraderTax,
} from "../lib/tax-rules";

export interface Ledger {
  transactions: Transaction[];
  platform: PlatformEarning[];
  journeys: Mileage[];
  vehicles: Vehicle[];
}

export async function loadLedger(businessId: string, from: string, to: string): Promise<Ledger> {
  const [transactions, platform, journeys, vehicles] = await Promise.all([
    db
      .select()
      .from(transactionsTable)
      .where(
        and(
          eq(transactionsTable.businessId, businessId),
          gte(transactionsTable.date, from),
          lte(transactionsTable.date, to),
          isNull(transactionsTable.deletedAt),
        ),
      )
      .orderBy(desc(transactionsTable.date)),
    db
      .select()
      .from(platformEarningsTable)
      .where(
        and(
          eq(platformEarningsTable.businessId, businessId),
          gte(platformEarningsTable.periodEnd, from),
          lte(platformEarningsTable.periodEnd, to),
          isNull(platformEarningsTable.deletedAt),
        ),
      ),
    db
      .select()
      .from(mileageLogsTable)
      .where(
        and(
          eq(mileageLogsTable.businessId, businessId),
          gte(mileageLogsTable.date, from),
          lte(mileageLogsTable.date, to),
          isNull(mileageLogsTable.deletedAt),
        ),
      ),
    db.select().from(vehiclesTable).where(eq(vehiclesTable.businessId, businessId)),
  ]);
  return { transactions, platform, journeys, vehicles };
}

const usesSimplifiedExpenses = (business: Business) => business.type !== "limited_company";

/** Deductible base of a transaction: net of VAT when the business is VAT registered. */
function basePence(t: Transaction, business: Business): number {
  const gross = toPence(t.amount);
  if (business.vatRegistered && t.vatAmount !== null) return gross - toPence(t.vatAmount);
  return gross;
}

export function mileageSummaryFromLedger(business: Business, taxYear: string, ledger: Ledger): MileageSummaryDto {
  const journeys = ledger.journeys.filter((j) => j.taxYear === taxYear || taxYearForDate(j.date) === taxYear);
  const vehicles = new Map(ledger.vehicles.map((v) => [v.id, v]));
  const byVehicle = new Map<string, number>();
  let privateMiles = 0;
  for (const j of journeys) {
    const miles = Number(j.miles);
    if (!j.isBusiness) {
      privateMiles += miles;
      continue;
    }
    const key = j.vehicleId && vehicles.has(j.vehicleId) ? j.vehicleId : "none";
    byVehicle.set(key, (byVehicle.get(key) ?? 0) + miles);
  }
  const inputs = [...byVehicle.entries()].map(([key, miles]) => {
    const v = key === "none" ? undefined : vehicles.get(key);
    return {
      vehicleId: v?.id ?? null,
      vehicleName: v?.name ?? "No vehicle linked",
      vehicleType: (v?.type as VehicleType | undefined) ?? ("unspecified" as const),
      claimMethod: (v?.claimMethod as "simplified_mileage" | "actual_costs" | "undecided" | undefined) ?? "undecided",
      businessMiles: Math.round(miles * 10) / 10,
    };
  });
  const { lines, notes } = estimateMileageClaims(business.type, taxYear, inputs);
  if (lines.some((l) => l.vehicleId && vehicles.get(l.vehicleId)?.claimMethod === "undecided")) {
    notes.push("Some vehicles have no claim method chosen yet (simplified mileage or actual costs). The mileage estimate assumes simplified mileage until you choose.");
  }
  const businessMiles = inputs.reduce((s, i) => s + i.businessMiles, 0);
  return {
    taxYear,
    businessMiles: Math.round(businessMiles * 10) / 10,
    privateMiles: Math.round(privateMiles * 10) / 10,
    estimatedClaim: penceToPounds(lines.reduce((s, l) => s + l.estimatedClaimPence, 0)),
    lines: lines.map(({ estimatedClaimPence, ...l }) => ({ ...l, estimatedClaim: penceToPounds(estimatedClaimPence) })),
    notes,
    rulesVerifiedAt: RULES_VERIFIED_AT,
  };
}

interface PnlInternal {
  dto: ProfitAndLossDto;
  incomePence: number;
  allowablePence: number;
  mileagePence: number;
  profitPence: number;
  expenseGroups: Map<string, number>;
}

export function profitAndLossFromLedger(business: Business, from: string, to: string, ledger: Ledger): PnlInternal {
  const notes: string[] = [];
  const income = new Map<string, number>();
  const expenses = new Map<string, number>();
  const groups = new Map<string, number>();
  let disallowed = 0;
  let excludedDeposits = 0;
  let notBusiness = 0;
  const vehicles = new Map(ledger.vehicles.map((v) => [v.id, v]));
  let replacedByMileage = 0;

  for (const t of ledger.transactions) {
    if (t.kind === "income") {
      if (t.excludedFromTotals) {
        excludedDeposits += 1;
        continue;
      }
      if (t.category === "Not business income") {
        notBusiness += 1;
        continue;
      }
      income.set(t.category, (income.get(t.category) ?? 0) + basePence(t, business));
      continue;
    }
    const base = basePence(t, business);
    const vehicle = t.vehicleId ? vehicles.get(t.vehicleId) : undefined;
    const replaced =
      usesSimplifiedExpenses(business) &&
      vehicle?.claimMethod === "simplified_mileage" &&
      MILEAGE_REPLACED_CATEGORIES.has(t.category);
    const allowablePart = !t.allowable || replaced ? 0 : applyPercent(base, t.businessUsePercent);
    if (replaced) replacedByMileage += base;
    disallowed += base - allowablePart;
    if (allowablePart > 0) {
      expenses.set(t.category, (expenses.get(t.category) ?? 0) + allowablePart);
      const group = categoryGroup(t.category);
      groups.set(group, (groups.get(group) ?? 0) + allowablePart);
    }
  }

  for (const p of ledger.platform) {
    const add = (label: string, pence: number) => {
      if (pence !== 0) income.set(label, (income.get(label) ?? 0) + pence);
    };
    add("Platform earnings (gross)", toPence(p.grossEarnings));
    add("Platform tips", toPence(p.tips));
    add("Platform bonuses", toPence(p.bonuses));
    add("Platform adjustments", toPence(p.adjustments));
    add("Platform refunds and deductions", -toPence(p.refundsDeductions));
    const fees = toPence(p.fees);
    if (fees > 0) {
      expenses.set("Platform fees and commissions", (expenses.get("Platform fees and commissions") ?? 0) + fees);
      const group = categoryGroup("Platform fees and commissions");
      groups.set(group, (groups.get(group) ?? 0) + fees);
    }
  }

  let mileagePence = 0;
  if (usesSimplifiedExpenses(business)) {
    const years = new Set<string>();
    for (const j of ledger.journeys) years.add(taxYearForDate(j.date));
    for (const year of years) {
      const summary = mileageSummaryFromLedger(business, year, {
        ...ledger,
        journeys: ledger.journeys.filter((j) => taxYearForDate(j.date) === year),
      });
      mileagePence += toPence(summary.estimatedClaim);
    }
    if (mileagePence > 0) {
      notes.push("The mileage claim is an estimate using HMRC simplified rates for each vehicle type and tax year. See the mileage report for the calculation.");
    }
  } else if (ledger.journeys.length > 0) {
    notes.push("Limited companies cannot use simplified mileage. Record mileage reimbursements paid to directors as expenses to include them.");
  }

  if (replacedByMileage > 0) {
    notes.push(`£${(replacedByMileage / 100).toFixed(2)} of fuel, repairs and insurance for vehicles using simplified mileage is not counted, to avoid claiming twice.`);
  }
  if (excludedDeposits > 0) {
    notes.push(`${excludedDeposits} bank deposit(s) matched to platform payouts are not counted again as income.`);
  }
  if (notBusiness > 0) notes.push(`${notBusiness} incoming payment(s) marked as not business income are excluded.`);
  const unmatchedPlatform = ledger.transactions.filter(
    (t) => t.kind === "income" && !t.excludedFromTotals && t.category === "Platform earnings",
  ).length;
  if (unmatchedPlatform > 0 && ledger.platform.length > 0) {
    notes.push(
      `${unmatchedPlatform} platform deposit(s) recorded as income are not matched to a platform statement. If the same earnings are also entered as a platform statement, match them to avoid counting the income twice.`,
    );
  }
  if (business.vatRegistered) notes.push("VAT-registered: figures are shown net of VAT where a VAT amount was recorded.");

  const incomePence = [...income.values()].reduce((a, b) => a + b, 0);
  const allowablePence = [...expenses.values()].reduce((a, b) => a + b, 0);
  const profitPence = incomePence - allowablePence - mileagePence;
  const toLines = (m: Map<string, number>, withGroup = false): ReportLine[] =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([label, pence]) => ({ label, amount: penceToPounds(pence), ...(withGroup ? { group: categoryGroup(label) } : {}) }));

  return {
    dto: {
      from,
      to,
      income: toLines(income),
      totalIncome: penceToPounds(incomePence),
      expenses: toLines(expenses, true),
      totalAllowableExpenses: penceToPounds(allowablePence),
      disallowedExpenses: penceToPounds(disallowed),
      mileageClaimEstimate: penceToPounds(mileagePence),
      netProfit: penceToPounds(profitPence),
      basis: `${business.accountingBasis === "accruals" ? "Accruals" : "Cash"} basis, from confirmed records only`,
      notes,
    },
    incomePence,
    allowablePence,
    mileagePence,
    profitPence,
    expenseGroups: groups,
  };
}

export async function profitAndLoss(business: Business, from: string, to: string): Promise<ProfitAndLossDto> {
  return profitAndLossFromLedger(business, from, to, await loadLedger(business.id, from, to)).dto;
}

export async function mileageSummary(business: Business, taxYear: string): Promise<MileageSummaryDto> {
  const { from, to } = taxYearRange(taxYear);
  return mileageSummaryFromLedger(business, taxYear, await loadLedger(business.id, from, to));
}

export async function cashFlow(business: Business, from: string, to: string): Promise<CashFlowDto> {
  const ledger = await loadLedger(business.id, from, to);
  const months = new Map<string, { in: number; out: number }>();
  for (let m = from.slice(0, 7) + "-01"; m <= to; m = addMonths(m, 1)) months.set(m.slice(0, 7), { in: 0, out: 0 });
  const bucket = (date: string) => months.get(date.slice(0, 7)) ?? months.set(date.slice(0, 7), { in: 0, out: 0 }).get(date.slice(0, 7))!;
  for (const t of ledger.transactions) {
    const b = bucket(t.date);
    if (t.kind === "income") b.in += toPence(t.amount);
    else b.out += toPence(t.amount);
  }
  let unreconciledPayouts = 0;
  for (const p of ledger.platform) {
    if (p.reconciledTransactionId) continue; // the bank deposit already counts as money in
    unreconciledPayouts += 1;
    bucket(p.payoutDate ?? p.periodEnd).in += toPence(p.payout);
  }
  const rows = [...months.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({ month, moneyIn: penceToPounds(v.in), moneyOut: penceToPounds(v.out), net: penceToPounds(v.in - v.out) }));
  const totalIn = [...months.values()].reduce((s, v) => s + v.in, 0);
  const totalOut = [...months.values()].reduce((s, v) => s + v.out, 0);
  const notes = ["Cash flow shows money actually moving in and out on the dates recorded, including private or non-business items."];
  if (unreconciledPayouts > 0) {
    notes.push(`${unreconciledPayouts} platform payout(s) are not matched to a bank deposit and are counted on their payout date.`);
  }
  return { from, to, months: rows, totalIn: penceToPounds(totalIn), totalOut: penceToPounds(totalOut), net: penceToPounds(totalIn - totalOut), notes };
}

export async function taxSummary(business: Business, taxYear: string): Promise<TaxSummaryDto> {
  const isCompany = business.type === "limited_company";
  const range = isCompany
    ? periodForBusiness(business, taxYearRange(taxYear).from)
    : { ...taxYearRange(taxYear), taxYear };
  const ledger = await loadLedger(business.id, range.from, range.to);
  const pnl = profitAndLossFromLedger(business, range.from, range.to, ledger);
  const mileage = mileageSummaryFromLedger(business, taxYear, ledger);
  let estimate: TaxSummaryDto["estimate"];
  if (business.type === "sole_trader") {
    const e = estimateSoleTraderTax(taxYear, pnl.profitPence, business.taxRegion);
    estimate = {
      available: e.available,
      label: "Estimated income tax and Class 4 National Insurance",
      lines: e.lines.map((l) => ({ label: l.label, amount: penceToPounds(l.pence) })),
      total: penceToPounds(e.totalPence),
      assumptions: e.assumptions,
    };
  } else if (isCompany) {
    const e = estimateCorporationTax(pnl.profitPence);
    estimate = {
      available: true,
      label: "Estimated corporation tax",
      lines: e.lines.map((l) => ({ label: l.label, amount: penceToPounds(l.pence) })),
      total: penceToPounds(e.totalPence),
      assumptions: e.assumptions,
    };
  } else {
    estimate = {
      available: false,
      label: "Tax estimate",
      lines: [],
      total: 0,
      assumptions: ["Tax estimates for partnerships and other structures are not available. Each partner's share is taxed on their own return."],
    };
  }
  return {
    taxYear,
    periodStart: range.from,
    periodEnd: range.to,
    businessType: business.type as TaxSummaryDto["businessType"],
    turnover: penceToPounds(pnl.incomePence),
    allowableExpenses: penceToPounds(pnl.allowablePence),
    expensesByGroup: [...pnl.expenseGroups.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([label, pence]) => ({ label, amount: penceToPounds(pence) })),
    mileage,
    netProfit: penceToPounds(pnl.profitPence),
    estimate,
    filingDeadline: isCompany ? null : selfAssessmentDeadline(taxYear),
    disclaimer:
      "These figures are calculated from the confirmed records in LECOVA and are estimates to help you prepare. LECOVA does not submit anything to HMRC, is not HMRC-recognised MTD software, and this is not tax advice. Check the figures, then enter them yourself or give them to your accountant.",
  };
}

export async function dashboard(business: Business, today = todayISO()): Promise<DashboardDto> {
  const period = periodForBusiness(business, today);
  const ledger = await loadLedger(business.id, period.from, period.to);
  const pnl = profitAndLossFromLedger(business, period.from, period.to, ledger);
  const mileageYear = period.taxYear ?? taxYearForDate(today);
  const mileage = mileageSummaryFromLedger(business, mileageYear, ledger);

  const openInvoices = await db
    .select()
    .from(invoicesTable)
    .where(and(eq(invoicesTable.businessId, business.id), eq(invoicesTable.status, "sent")));
  let outstanding = 0;
  let overdue = 0;
  let overdueCount = 0;
  for (const inv of openInvoices) {
    const due = toPence(inv.total) - toPence(inv.amountPaid);
    outstanding += due;
    if (inv.dueDate < today) {
      overdue += due;
      overdueCount += 1;
    }
  }

  const platformTotals = ledger.platform.reduce(
    (acc, p) => ({
      gross: acc.gross + toPence(p.grossEarnings),
      tips: acc.tips + toPence(p.tips),
      fees: acc.fees + toPence(p.fees),
      payouts: acc.payouts + toPence(p.payout),
    }),
    { gross: 0, tips: 0, fees: 0, payouts: 0 },
  );

  const [{ docs }] = await db
    .select({ docs: sql<number>`count(*)::int` })
    .from(documentsTable)
    .where(and(eq(documentsTable.businessId, business.id), eq(documentsTable.status, "needs_review"), isNull(documentsTable.deletedAt)));
  const [{ rows }] = await db
    .select({ rows: sql<number>`count(*)::int` })
    .from(importRowsTable)
    .where(and(eq(importRowsTable.businessId, business.id), eq(importRowsTable.decision, "pending")));

  // Rolling 12-month turnover for the VAT threshold check.
  const rollingFrom = addDays(addMonths(today, -12), 1);
  const rolling = await loadLedger(business.id, rollingFrom, today);
  const rollingTurnover =
    rolling.transactions
      .filter((t) => t.kind === "income" && !t.excludedFromTotals && t.category !== "Not business income")
      .reduce((s, t) => s + toPence(t.amount), 0) +
    rolling.platform.reduce((s, p) => s + toPence(p.grossEarnings) + toPence(p.tips) + toPence(p.bonuses), 0);

  const recent = await db
    .select()
    .from(transactionsTable)
    .where(and(eq(transactionsTable.businessId, business.id), isNull(transactionsTable.deletedAt)))
    .orderBy(desc(transactionsTable.date), desc(transactionsTable.createdAt))
    .limit(6);

  return {
    taxYear: period.taxYear ?? period.label,
    periodStart: period.from,
    periodEnd: period.to,
    income: penceToPounds(pnl.incomePence),
    expenses: penceToPounds(pnl.allowablePence),
    profit: penceToPounds(pnl.profitPence),
    mileageMiles: mileage.businessMiles,
    mileageClaimEstimate: business.type === "limited_company" ? 0 : mileage.estimatedClaim,
    outstandingInvoices: {
      count: openInvoices.length,
      total: penceToPounds(outstanding),
      overdueCount,
      overdueTotal: penceToPounds(overdue),
    },
    platform:
      ledger.platform.length > 0
        ? {
            gross: penceToPounds(platformTotals.gross),
            tips: penceToPounds(platformTotals.tips),
            fees: penceToPounds(platformTotals.fees),
            payouts: penceToPounds(platformTotals.payouts),
          }
        : null,
    pendingReview: { documents: docs, importRows: rows },
    vatThreshold: {
      rolling12MonthTurnover: penceToPounds(rollingTurnover),
      threshold: penceToPounds(VAT_REGISTRATION_THRESHOLD_PENCE),
      percent: Math.min(100, Math.round((rollingTurnover / VAT_REGISTRATION_THRESHOLD_PENCE) * 100)),
    },
    filingDeadline: period.taxYear ? selfAssessmentDeadline(period.taxYear) : null,
    recent: recent.map(transactionDto),
    businessType: business.type as DashboardDto["businessType"],
  };
}

/** Likely duplicates: same kind, same amount, within ±3 days, not deleted. */
export async function findDuplicateTransactions(
  businessId: string,
  kind: string,
  date: string,
  amountPence: number,
  excludeId?: string,
) {
  const rows = await db
    .select()
    .from(transactionsTable)
    .where(
      and(
        eq(transactionsTable.businessId, businessId),
        eq(transactionsTable.kind, kind),
        eq(transactionsTable.amount, (amountPence / 100).toFixed(2)),
        gte(transactionsTable.date, addDays(date, -3)),
        lte(transactionsTable.date, addDays(date, 3)),
        isNull(transactionsTable.deletedAt),
      ),
    )
    .limit(5);
  return rows.filter((r) => r.id !== excludeId);
}

