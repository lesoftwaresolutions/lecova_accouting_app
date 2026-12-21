/**
 * LECOVA accounting assistant.
 *
 * Deterministic and free to run: the question is matched to a supported
 * intent and answered ONLY with figures computed from this business's
 * confirmed records by the same engine as the reports. It never guesses,
 * never changes records, never claims to file anything with HMRC, and labels
 * every figure as confirmed or estimate, with the date range used.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import type { AssistantAnswerDto } from "@workspace/contracts";
import { db, documentsTable, importRowsTable, invoicesTable, type Business } from "@workspace/db";
import { formatGBP, penceToPounds, toPence } from "../lib/money";
import { addDays, addMonths, monthEnd, monthStart, periodForBusiness, taxYearForDate, taxYearRange, todayISO } from "../lib/periods";
import { RULES_VERIFIED_AT } from "../lib/tax-rules";
import { loadLedger, mileageSummaryFromLedger, profitAndLossFromLedger, taxSummary } from "./ledger";

const SUGGESTIONS = [
  "How much income did I record this month?",
  "What were my biggest expenses this tax year?",
  "Which invoices are overdue?",
  "What were my delivery earnings last month?",
  "How much did I spend on fuel this year?",
  "Summarise my business performance",
  "Compare this month with last month",
  "How many business miles have I logged?",
];

type Period = { from: string; to: string; label: string };

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export function resolvePeriod(q: string, business: Business, today = todayISO(), fallback: "month" | "year" = "year"): Period {
  const s = q.toLowerCase();
  const fy = periodForBusiness(business, today);
  if (/\btoday\b/.test(s)) return { from: today, to: today, label: "today" };
  if (/\bthis week\b/.test(s)) {
    const dow = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
    return { from: addDays(today, -dow), to: today, label: "this week (Monday to today)" };
  }
  if (/\blast week\b/.test(s)) {
    const dow = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
    const start = addDays(today, -dow - 7);
    return { from: start, to: addDays(start, 6), label: "last week" };
  }
  if (/\blast month\b|\bprevious month\b/.test(s)) {
    const start = addMonths(monthStart(today), -1);
    return { from: start, to: monthEnd(start), label: `last month (${monthName(start)})` };
  }
  if (/\bthis month\b|\bmonth to date\b/.test(s)) return { from: monthStart(today), to: today, label: `this month (${monthName(today)}, to date)` };
  const ty = /\b(20\d{2})[-/](\d{2})\b/.exec(s);
  if (ty && (Number(ty[1]) + 1) % 100 === Number(ty[2])) {
    const r = taxYearRange(`${ty[1]}-${ty[2]}`);
    return { ...r, label: `the ${ty[1]}-${ty[2]} tax year` };
  }
  if (/\blast (tax |financial )?year\b|\bprevious (tax )?year\b/.test(s)) {
    const prev = periodForBusiness(business, addDays(fy.from, -1));
    return { from: prev.from, to: prev.to, label: business.type === "limited_company" ? "the previous financial year" : `the ${prev.taxYear} tax year` };
  }
  for (let i = 0; i < 12; i++) {
    if (new RegExp(`\\b(in |for |during )?${MONTHS[i]}\\b`).test(s) || new RegExp(`\\b${MONTHS[i].slice(0, 3)}\\b`).test(s.replace(/\bmay\b(?= i\b)/, ""))) {
      if (MONTHS[i] === "may" && !/\b(in|for|during) may\b/.test(s)) continue;
      // An explicit year ("July 2025", "jul 2025") wins; otherwise the most recent such month.
      const named = new RegExp(`\\b${MONTHS[i].slice(0, 3)}[a-z]*\\s+(20\\d{2})\\b`).exec(s);
      const year = named ? Number(named[1]) : Number(today.slice(0, 4));
      let start = `${year}-${String(i + 1).padStart(2, "0")}-01`;
      if (!named && start > today) start = `${year - 1}-${String(i + 1).padStart(2, "0")}-01`;
      return { from: start, to: monthEnd(start), label: monthName(start) };
    }
  }
  if (/\bthis (tax |financial )?year\b|\byear to date\b|\bso far\b/.test(s) || fallback === "year") {
    return { from: fy.from, to: today < fy.to ? today : fy.to, label: business.type === "limited_company" ? "this financial year to date" : `the ${fy.taxYear} tax year to date` };
  }
  return { from: monthStart(today), to: today, label: `this month (${monthName(today)}, to date)` };
}

function monthName(date: string): string {
  return new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
}

async function reviewNotes(businessId: string): Promise<string[]> {
  const [{ docs }] = await db
    .select({ docs: sql<number>`count(*)::int` })
    .from(documentsTable)
    .where(and(eq(documentsTable.businessId, businessId), eq(documentsTable.status, "needs_review"), isNull(documentsTable.deletedAt)));
  const [{ rows }] = await db
    .select({ rows: sql<number>`count(*)::int` })
    .from(importRowsTable)
    .where(and(eq(importRowsTable.businessId, businessId), eq(importRowsTable.decision, "pending")));
  const notes: string[] = [];
  if (docs > 0) notes.push(`${docs} scanned document(s) are waiting for your review and are not included.`);
  if (rows > 0) notes.push(`${rows} bank statement row(s) are waiting for review and are not included.`);
  return notes;
}

type Answer = AssistantAnswerDto;

export async function answerQuestion(business: Business, question: string, today = todayISO()): Promise<Answer> {
  const q = question.toLowerCase();
  const base = (await reviewNotes(business.id));
  const answer = (a: Omit<Answer, "dataNotes" | "suggestions"> & { dataNotes?: string[] }): Answer => ({
    ...a,
    dataNotes: [...(a.dataNotes ?? []), ...base],
    suggestions: SUGGESTIONS.filter((s) => s.toLowerCase() !== q).slice(0, 4),
  });

  if (/\b(submit|file|send)\b.*\b(return|hmrc|tax)\b|\bfile my\b/.test(q)) {
    return answer({
      intent: "filing",
      supported: true,
      period: null,
      figures: [],
      answer:
        "LECOVA does not submit tax returns or connect to HMRC. You can use the Self Assessment summary to review your figures, then enter them yourself in HMRC's online service or give them to your accountant.",
    });
  }

  if (/\b(overdue|unpaid|outstanding|owed|owe me|haven'?t paid)\b/.test(q) && /invoice|owe|paid|customer|client|outstanding/.test(q)) {
    const rows = await db.select().from(invoicesTable).where(and(eq(invoicesTable.businessId, business.id), eq(invoicesTable.status, "sent")));
    const overdue = rows.filter((i) => i.dueDate < today);
    const unpaid = rows.reduce((s, i) => s + toPence(i.total) - toPence(i.amountPaid), 0);
    const overdueTotal = overdue.reduce((s, i) => s + toPence(i.total) - toPence(i.amountPaid), 0);
    const list = overdue
      .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
      .slice(0, 10)
      .map((i) => `${i.invoiceNumber} – ${i.customerName ?? "customer"} – ${formatGBP(toPence(i.total) - toPence(i.amountPaid))}, due ${i.dueDate}`);
    return answer({
      intent: "overdue_invoices",
      supported: true,
      period: { from: today, to: today, label: `as of ${today}` },
      figures: [
        { label: "Overdue invoices", amount: penceToPounds(overdueTotal), status: "confirmed" },
        { label: "All unpaid sent invoices", amount: penceToPounds(unpaid), status: "confirmed" },
      ],
      answer: overdue.length
        ? `You have ${overdue.length} overdue invoice(s) totalling ${formatGBP(overdueTotal)}:\n${list.join("\n")}`
        : rows.length
          ? `None of your ${rows.length} unpaid invoice(s) are overdue yet. ${formatGBP(unpaid)} is still to be paid.`
          : "You have no unpaid invoices marked as sent. (Draft invoices are not counted.)",
      dataNotes: ["Only invoices marked as sent are counted. Payments are only known if you recorded them in LECOVA."],
    });
  }

  const compare = /\b(compare|comparison|versus|vs\.?|than last|against last)\b/.test(q);
  if (compare) {
    const thisStart = monthStart(today);
    const lastStart = addMonths(thisStart, -1);
    const lastEndSameDay = addDays(addMonths(today, -1), 0) > monthEnd(lastStart) ? monthEnd(lastStart) : addMonths(today, -1);
    const [cur, prev, prevFull] = await Promise.all([
      loadLedger(business.id, thisStart, today),
      loadLedger(business.id, lastStart, lastEndSameDay),
      loadLedger(business.id, lastStart, monthEnd(lastStart)),
    ]);
    const a = profitAndLossFromLedger(business, thisStart, today, cur);
    const b = profitAndLossFromLedger(business, lastStart, lastEndSameDay, prev);
    const c = profitAndLossFromLedger(business, lastStart, monthEnd(lastStart), prevFull);
    const diff = (x: number, y: number) => (y === 0 ? (x === 0 ? "no change" : "up from nothing") : `${x >= y ? "up" : "down"} ${Math.abs(Math.round(((x - y) / Math.abs(y)) * 100))}%`);
    return answer({
      intent: "compare_months",
      supported: true,
      period: { from: lastStart, to: today, label: `${monthName(today)} to date vs the same days of ${monthName(lastStart)}` },
      figures: [
        { label: `Income ${monthName(today)} to date`, amount: penceToPounds(a.incomePence), status: "confirmed" },
        { label: `Income ${monthName(lastStart)} (same days)`, amount: penceToPounds(b.incomePence), status: "confirmed" },
        { label: `Expenses ${monthName(today)} to date`, amount: penceToPounds(a.allowablePence), status: "confirmed" },
        { label: `Expenses ${monthName(lastStart)} (same days)`, amount: penceToPounds(b.allowablePence), status: "confirmed" },
        { label: `Income ${monthName(lastStart)} (whole month)`, amount: penceToPounds(c.incomePence), status: "confirmed" },
      ],
      answer: `Comparing ${monthName(today)} so far with the same days last month: income is ${formatGBP(a.incomePence)} (${diff(a.incomePence, b.incomePence)}) and allowable expenses are ${formatGBP(a.allowablePence)} (${diff(a.allowablePence, b.allowablePence)}). For reference, the whole of ${monthName(lastStart)} had ${formatGBP(c.incomePence)} income.`,
    });
  }

  if (/\b(deliver|delivery|platform|uber|deliveroo|just ?eat|rider|courier|tips?)\b/.test(q)) {
    const period = resolvePeriod(q, business, today, "year");
    const ledger = await loadLedger(business.id, period.from, period.to);
    const sum = (f: (p: (typeof ledger.platform)[number]) => string) => ledger.platform.reduce((s, p) => s + toPence(f(p)), 0);
    const gross = sum((p) => p.grossEarnings);
    const tips = sum((p) => p.tips);
    const bonuses = sum((p) => p.bonuses);
    const fees = sum((p) => p.fees);
    const payouts = sum((p) => p.payout);
    const deposits = ledger.transactions.filter((t) => t.kind === "income" && !t.excludedFromTotals && t.category === "Platform earnings");
    const depositTotal = deposits.reduce((s, t) => s + toPence(t.amount), 0);
    const notes: string[] = [];
    if (!ledger.platform.length && !deposits.length) notes.push("No platform statements or platform deposits are recorded for this period.");
    if (deposits.length && ledger.platform.length) notes.push(`${deposits.length} platform deposit(s) are not matched to a statement; check they are not the same earnings counted twice.`);
    return answer({
      intent: "delivery_earnings",
      supported: true,
      period,
      figures: [
        { label: "Gross platform earnings (statements)", amount: penceToPounds(gross), status: "confirmed" },
        { label: "Tips", amount: penceToPounds(tips), status: "confirmed" },
        { label: "Bonuses", amount: penceToPounds(bonuses), status: "confirmed" },
        { label: "Platform fees", amount: penceToPounds(fees), status: "confirmed" },
        { label: "Payouts received (statements)", amount: penceToPounds(payouts), status: "confirmed" },
        { label: "Other platform deposits recorded as income", amount: penceToPounds(depositTotal), status: "confirmed" },
      ],
      answer: ledger.platform.length
        ? `For ${period.label}, your platform statements show ${formatGBP(gross)} gross earnings, ${formatGBP(tips)} tips and ${formatGBP(bonuses)} bonuses, with ${formatGBP(fees)} in platform fees. You were paid out ${formatGBP(payouts)}.${depositTotal ? ` A further ${formatGBP(depositTotal)} of platform deposits is recorded as income without a statement.` : ""}`
        : depositTotal
          ? `For ${period.label} you have ${formatGBP(depositTotal)} of platform deposits recorded as income, but no platform statements, so gross earnings, tips and fees are not known.`
          : `I couldn't find any delivery platform earnings for ${period.label}.`,
      dataNotes: notes,
    });
  }

  if (/\b(fuel|petrol|diesel|charging|charge point|ev charge)\b/.test(q)) {
    const period = resolvePeriod(q, business, today, "year");
    const ledger = await loadLedger(business.id, period.from, period.to);
    const fuel = ledger.transactions.filter(
      (t) => t.kind === "expense" && (t.category === "Vehicle fuel and charging" || /\b(fuel|petrol|diesel|unleaded|charging)\b/i.test(t.description)),
    );
    const total = fuel.reduce((s, t) => s + toPence(t.amount), 0);
    return answer({
      intent: "fuel_spend",
      supported: true,
      period,
      figures: [{ label: "Fuel and charging spend", amount: penceToPounds(total), status: "confirmed" }],
      answer: fuel.length
        ? `You recorded ${fuel.length} fuel or charging expense(s) totalling ${formatGBP(total)} for ${period.label}.`
        : `I couldn't find any fuel or charging expenses for ${period.label}.`,
      dataNotes: ["This is the amount spent, before business-use percentage. If a vehicle uses simplified mileage, its fuel is not an allowable expense."],
    });
  }

  if (/\b(mile|miles|mileage|journey|journeys|trip)\b/.test(q)) {
    const period = resolvePeriod(q, business, today, "year");
    const ledger = await loadLedger(business.id, period.from, period.to);
    const year = taxYearForDate(period.to);
    const summary = mileageSummaryFromLedger(business, year, { ...ledger, journeys: ledger.journeys.filter((j) => taxYearForDate(j.date) === year) });
    const miles = ledger.journeys.filter((j) => j.isBusiness).reduce((s, j) => s + Number(j.miles), 0);
    return answer({
      intent: "mileage",
      supported: true,
      period,
      figures: [
        { label: "Business miles", amount: Math.round(miles * 10) / 10, status: "confirmed" },
        ...(business.type === "limited_company" ? [] : [{ label: `Mileage claim estimate (${year})`, amount: summary.estimatedClaim, status: "estimate" as const }]),
      ],
      answer: `You logged ${Math.round(miles * 10) / 10} business miles for ${period.label}.${
        business.type === "limited_company" ? "" : ` Using HMRC simplified rates for each vehicle, the ${year} claim estimate is ${formatGBP(toPence(summary.estimatedClaim))}.`
      }`,
      dataNotes: summary.notes,
    });
  }

  if (/\b(biggest|largest|top|most|main)\b.*\b(expense|expenses|cost|costs|spend|spending|outgoing)\b|\bwhere.*money.*go/.test(q)) {
    const period = resolvePeriod(q, business, today, "year");
    const ledger = await loadLedger(business.id, period.from, period.to);
    const pnl = profitAndLossFromLedger(business, period.from, period.to, ledger);
    const top = pnl.dto.expenses.slice(0, 5);
    const biggest = ledger.transactions.filter((t) => t.kind === "expense").sort((a, b) => toPence(b.amount) - toPence(a.amount)).slice(0, 5);
    return answer({
      intent: "top_expenses",
      supported: true,
      period,
      figures: top.map((l) => ({ label: l.label, amount: l.amount, status: "confirmed" as const })),
      answer: top.length
        ? `Your biggest allowable expense categories for ${period.label} are:\n${top.map((l, i) => `${i + 1}. ${l.label}: ${formatGBP(toPence(l.amount))}`).join("\n")}\n\nLargest single expenses:\n${biggest.map((t) => `• ${t.date} ${t.description}: ${formatGBP(toPence(t.amount))}`).join("\n")}`
        : `I couldn't find any allowable expenses for ${period.label}.`,
    });
  }

  if (/\b(how much tax|tax bill|tax (estimate|owe|due)|owe hmrc|corporation tax|national insurance)\b/.test(q)) {
    const year = taxYearForDate(today);
    const s = await taxSummary(business, year);
    return answer({
      intent: "tax_estimate",
      supported: true,
      period: { from: s.periodStart, to: s.periodEnd, label: business.type === "limited_company" ? "the current financial year" : `the ${year} tax year` },
      figures: [
        { label: "Profit so far (from records)", amount: s.netProfit, status: "estimate" },
        ...(s.estimate.available ? [{ label: s.estimate.label, amount: s.estimate.total, status: "estimate" as const }] : []),
      ],
      answer: s.estimate.available
        ? `Based on the records entered so far, ${s.estimate.label.toLowerCase()} is about ${formatGBP(toPence(s.estimate.total))} on a profit of ${formatGBP(toPence(s.netProfit))}. This is a rough estimate, not tax advice or your actual bill.`
        : `I can't estimate tax for this business: ${s.estimate.assumptions[0]}`,
      dataNotes: [...s.estimate.assumptions, `Tax rules last checked ${RULES_VERIFIED_AT}.`],
    });
  }

  if (/\bvat\b/.test(q)) {
    const from = addDays(addMonths(today, -12), 1);
    const ledger = await loadLedger(business.id, from, today);
    const pnl = profitAndLossFromLedger(business, from, today, ledger);
    return answer({
      intent: "vat_threshold",
      supported: true,
      period: { from, to: today, label: "the last 12 months" },
      figures: [{ label: "Taxable turnover, last 12 months", amount: penceToPounds(pnl.incomePence), status: "estimate" }],
      answer: `Your recorded business income over the last 12 months is ${formatGBP(pnl.incomePence)}, against the £90,000 VAT registration threshold.${business.vatRegistered ? " Your business is set as VAT registered." : ""}`,
      dataNotes: ["Some income (for example certain exempt sales) does not count towards the threshold. Check HMRC guidance if you are close to it."],
    });
  }

  const wantsIncome = /\b(income|earn|earned|earnings|made|make|turnover|revenue|sales|takings|money in)\b/.test(q);
  const wantsExpenses = /\b(expense|expenses|spend|spent|costs?|outgoings?)\b/.test(q);
  const wantsSummary = /\b(summar\w*|perform\w*|profit\w*|overview|how am i doing|how is my business|how's business|doing)\b/.test(q);

  if (wantsIncome || wantsExpenses || wantsSummary) {
    const period = resolvePeriod(q, business, today, /\bmonth\b/.test(q) ? "month" : "year");
    const ledger = await loadLedger(business.id, period.from, period.to);
    const pnl = profitAndLossFromLedger(business, period.from, period.to, ledger);
    const count = ledger.transactions.length + ledger.platform.length;
    const figures: Answer["figures"] = [];
    if (wantsIncome || wantsSummary) figures.push({ label: "Income recorded", amount: penceToPounds(pnl.incomePence), status: "confirmed" });
    if (wantsExpenses || wantsSummary) figures.push({ label: "Allowable expenses recorded", amount: penceToPounds(pnl.allowablePence), status: "confirmed" });
    if (wantsSummary) {
      if (pnl.mileagePence) figures.push({ label: "Mileage claim", amount: penceToPounds(pnl.mileagePence), status: "estimate" });
      figures.push({ label: "Profit", amount: penceToPounds(pnl.profitPence), status: "estimate" });
    }
    let text: string;
    if (!count) text = `I couldn't find any confirmed records for ${period.label}.`;
    else if (wantsSummary) {
      const top = pnl.dto.expenses[0];
      text = `For ${period.label}: income ${formatGBP(pnl.incomePence)}, allowable expenses ${formatGBP(pnl.allowablePence)}${pnl.mileagePence ? `, estimated mileage claim ${formatGBP(pnl.mileagePence)}` : ""}, giving an estimated profit of ${formatGBP(pnl.profitPence)}.${top ? ` Your largest cost category is ${top.label} (${formatGBP(toPence(top.amount))}).` : ""}`;
    } else if (wantsIncome && wantsExpenses) {
      text = `For ${period.label} you recorded ${formatGBP(pnl.incomePence)} of income and ${formatGBP(pnl.allowablePence)} of allowable expenses.`;
    } else if (wantsIncome) {
      text = `You recorded ${formatGBP(pnl.incomePence)} of business income for ${period.label}.`;
    } else {
      text = `You recorded ${formatGBP(pnl.allowablePence)} of allowable expenses for ${period.label}${toPence(String(pnl.dto.disallowedExpenses)) ? `, plus ${formatGBP(Math.round(pnl.dto.disallowedExpenses * 100))} that is not allowable for tax` : ""}.`;
    }
    return answer({ intent: wantsSummary ? "summary" : wantsIncome ? "income" : "expenses", supported: true, period, figures, answer: text, dataNotes: pnl.dto.notes });
  }

  return answer({
    intent: "unsupported",
    supported: false,
    period: null,
    figures: [],
    answer:
      "I can only answer questions about the records in LECOVA, such as income, expenses, invoices, delivery earnings, fuel, mileage, VAT threshold and tax estimates. Try one of the suggestions below. For tax advice, please speak to an accountant.",
  });
}
