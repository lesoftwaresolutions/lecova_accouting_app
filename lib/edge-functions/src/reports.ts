/**
 * "reports" Edge Function: the read-only figures the API server's report
 * endpoints produce, computed by the same shared engine (ledger-core) from the
 * caller's own Supabase data. It never writes.
 *
 *   GET  /reports/dashboard                     DashboardDto          (API: /dashboard/summary)
 *   GET  /reports/profit-and-loss?from&to|taxYear
 *   GET  /reports/cash-flow?from&to|taxYear
 *   GET  /reports/tax-summary?taxYear
 *   GET  /reports/mileage-summary?taxYear       (API: /mileage/summary)
 *   GET  /reports/legacy/dashboard              original /dashboard shape
 *   GET  /reports/legacy/self-assessment/:taxYear
 *   POST /reports/assistant  {"question": "..."}  (API: /assistant/ask)
 *
 * Header X-Business-Id picks the business, as with the API server.
 */
import { AssistantQuestion } from "@workspace/contracts";
import { cashFlow, dashboard, mileageSummary, profitAndLoss, taxSummary } from "../../../artifacts/api-server/src/services/ledger-core";
import { answerQuestion } from "../../../artifacts/api-server/src/services/assistant-core";
import { legacyDashboard, legacySelfAssessment } from "../../../artifacts/api-server/src/services/legacy-reports";
import { currentTaxYear, isTaxYear, periodForBusiness, taxYearRange, todayISO } from "../../../artifacts/api-server/src/lib/periods";
import type { Business } from "@workspace/db";
import { userClient } from "./shared/auth";
import { HttpError, badRequest, json, serveWith } from "./shared/http";
import { resolveBusiness, supabaseLedgerSource } from "./shared/supabase-source";

function param(url: URL, name: string): string | undefined {
  const v = url.searchParams.get(name);
  return v ? v : undefined;
}

function dateParam(url: URL, name: string): string | undefined {
  const v = param(url, name);
  if (v !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw badRequest(`${name} must be YYYY-MM-DD`);
  return v;
}

function taxYearParam(url: URL): string {
  const taxYear = param(url, "taxYear") ?? currentTaxYear();
  if (!isTaxYear(taxYear)) throw badRequest("taxYear must look like 2025-26");
  return taxYear;
}

/** Same rules as the API server's report range. */
function range(url: URL, business: Business) {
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

async function readJson(req: Request): Promise<unknown> {
  const text = await req.text();
  if (text.length > 10_000) throw new HttpError(413, "too_large", "The request is too large.");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "bad_json", "The request body is not valid JSON.");
  }
}

export const handler = serveWith(async (req) => {
  const url = new URL(req.url);
  // The path seen here starts with the function name (/reports/...).
  const path = url.pathname.replace(/^.*?\/reports(?=\/|$)/, "").replace(/\/+$/, "") || "/";

  const routes: Record<string, string> = {
    "/dashboard": "GET",
    "/profit-and-loss": "GET",
    "/cash-flow": "GET",
    "/tax-summary": "GET",
    "/mileage-summary": "GET",
    "/legacy/dashboard": "GET",
    "/assistant": "POST",
  };
  const saMatch = /^\/legacy\/self-assessment\/([^/]+)$/.exec(path);
  const method = saMatch ? "GET" : routes[path];
  if (!method) throw new HttpError(404, "not_found", "Not found");
  if (req.method !== method) throw new HttpError(405, "method_not_allowed", `Use ${method}.`);

  const { sb, userId } = await userClient(req);
  const { business } = await resolveBusiness(sb, userId, req.headers.get("x-business-id"));
  const src = supabaseLedgerSource(sb);

  if (saMatch) {
    const taxYear = decodeURIComponent(saMatch[1]);
    if (!isTaxYear(taxYear)) throw badRequest("taxYear must look like 2025-26");
    return json(req, 200, legacySelfAssessment(business, await taxSummary(src, business, taxYear)));
  }
  switch (path) {
    case "/dashboard":
      return json(req, 200, await dashboard(src, business));
    case "/legacy/dashboard":
      return json(req, 200, legacyDashboard(await dashboard(src, business)));
    case "/profit-and-loss": {
      const r = range(url, business);
      return json(req, 200, await profitAndLoss(src, business, r.from, r.to));
    }
    case "/cash-flow": {
      const r = range(url, business);
      return json(req, 200, await cashFlow(src, business, r.from, r.to));
    }
    case "/tax-summary":
      return json(req, 200, await taxSummary(src, business, taxYearParam(url)));
    case "/mileage-summary":
      return json(req, 200, await mileageSummary(src, business, taxYearParam(url)));
    case "/assistant": {
      const parsed = AssistantQuestion.safeParse(await readJson(req));
      if (!parsed.success) throw new HttpError(400, "validation_error", "Some details need attention", parsed.error.flatten());
      return json(req, 200, await answerQuestion(src, business, parsed.data.question));
    }
  }
  throw new HttpError(404, "not_found", "Not found");
});
