/**
 * UK tax year and accounting period helpers. Dates are ISO strings
 * (YYYY-MM-DD) compared lexically; no timezone conversion is involved.
 */
import type { Business } from "@workspace/db";

export function todayISO(now: Date = new Date()): string {
  // Use UK local date so "today" matches the user's calendar.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** "2025-26" for any date from 6 April 2025 to 5 April 2026. */
export function taxYearForDate(date: string): string {
  const year = Number(date.slice(0, 4));
  const monthDay = date.slice(5);
  const start = monthDay >= "04-06" ? year : year - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}

export function isTaxYear(value: string): boolean {
  const m = /^(\d{4})-(\d{2})$/.exec(value);
  return Boolean(m && (Number(m[1]) + 1) % 100 === Number(m[2]));
}

export function taxYearRange(taxYear: string): { from: string; to: string } {
  const start = Number(taxYear.slice(0, 4));
  return { from: `${start}-04-06`, to: `${start + 1}-04-05` };
}

export function currentTaxYear(now: Date = new Date()): string {
  return taxYearForDate(todayISO(now));
}

/** Online Self Assessment deadline: 31 January after the tax year ends. */
export function selfAssessmentDeadline(taxYear: string): string {
  return `${Number(taxYear.slice(0, 4)) + 2}-01-31`;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1, 12));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0, 12)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round(
    (new Date(`${to}T12:00:00Z`).getTime() - new Date(`${from}T12:00:00Z`).getTime()) / 86_400_000,
  );
}

export function monthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

export function monthEnd(date: string): string {
  return addDays(addMonths(monthStart(date), 1), -1);
}

/**
 * The accounting period that contains `date` for this business.
 * Sole traders/partnerships: the UK tax year (6 April – 5 April).
 * Limited companies: the company's financial year from its settings.
 */
export function periodForBusiness(
  business: Pick<Business, "type" | "financialYearStartMonth" | "financialYearStartDay">,
  date: string,
): { from: string; to: string; label: string; taxYear: string | null } {
  if (business.type !== "limited_company") {
    const taxYear = taxYearForDate(date);
    return { ...taxYearRange(taxYear), label: `${taxYear} tax year`, taxYear };
  }
  const month = String(business.financialYearStartMonth).padStart(2, "0");
  const day = String(business.financialYearStartDay).padStart(2, "0");
  const year = Number(date.slice(0, 4));
  let from = `${year}-${month}-${day}`;
  if (date < from) from = `${year - 1}-${month}-${day}`;
  const to = addDays(addMonths(from, 12), -1);
  return { from, to, label: `Financial year ${from} to ${to}`, taxYear: null };
}
