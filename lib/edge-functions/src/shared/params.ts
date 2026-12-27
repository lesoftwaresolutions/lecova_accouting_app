/** Query parameters with the API server's rules and messages. */
import type { Business } from "@workspace/accounting-core/records";
import { currentTaxYear, isTaxYear, periodForBusiness, taxYearRange, todayISO } from "@workspace/accounting-core/periods";
import { badRequest } from "./http";

export function param(url: URL, name: string): string | undefined {
  const v = url.searchParams.get(name);
  return v ? v : undefined;
}

export function dateParam(url: URL, name: string): string | undefined {
  const v = param(url, name);
  if (v !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw badRequest(`${name} must be YYYY-MM-DD`);
  return v;
}

export function taxYearParam(url: URL): string {
  const taxYear = param(url, "taxYear") ?? currentTaxYear();
  if (!isTaxYear(taxYear)) throw badRequest("taxYear must look like 2025-26");
  return taxYear;
}

/** Same rules as the API server's report range. */
export function range(url: URL, business: Business) {
  const taxYear = param(url, "taxYear");
  if (taxYear) {
    if (!isTaxYear(taxYear)) throw badRequest("taxYear must look like 2025-26");
    return taxYearRange(taxYear);
  }
  const def = periodForBusiness(business, todayISO());
  const from = dateParam(url, "from") ?? def.from;
  const to = dateParam(url, "to") ?? def.to;
  if (to < from) throw badRequest("'to' must be on or after 'from'");
  return { from, to };
}

