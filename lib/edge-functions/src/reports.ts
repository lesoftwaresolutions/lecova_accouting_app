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
 *   GET  /reports/legacy/mileage?taxYear        original /mileage list (per-journey average rate)
 *   GET  /reports/legacy/self-assessment/:taxYear
 *   POST /reports/assistant  {"question": "..."}  (API: /assistant/ask)
 *
 * Header X-Business-Id picks the business, as with the API server.
 */
import { AssistantQuestion } from "@workspace/contracts";
import { cashFlow, dashboard, mileageSummary, profitAndLoss, taxSummary } from "../../../artifacts/api-server/src/services/ledger-core";
import { answerQuestion } from "../../../artifacts/api-server/src/services/assistant-core";
import { legacyDashboard, legacySelfAssessment } from "../../../artifacts/api-server/src/services/legacy-reports";
import { isTaxYear, taxYearRange } from "../../../artifacts/api-server/src/lib/periods";
import type { Mileage } from "@workspace/db";
import { userClient } from "./shared/auth";
import { HttpError, badRequest, json, serveWith } from "./shared/http";
import { range, taxYearParam } from "./shared/params";
import { all, resolveBusiness, supabaseLedgerSource } from "./shared/supabase-source";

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
    "/legacy/mileage": "GET",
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
    case "/legacy/mileage": {
      // Same as the API server's original GET /mileage: each journey shows the
      // year's average rate; the vehicle-by-vehicle claim is /mileage-summary.
      const taxYear = taxYearParam(url);
      const r = taxYearRange(taxYear);
      const rows = await all<Mileage>("mileage_logs", () =>
        sb.from("mileage_logs").select("*").eq("business_id", business.id).gte("date", r.from).lte("date", r.to)
          .is("deleted_at", null).order("date", { ascending: false }).order("created_at", { ascending: false }).order("id"));
      const summary = await mileageSummary(src, business, taxYear);
      const averageRate = summary.estimatedClaim / (summary.businessMiles || 1);
      return json(req, 200, rows.map((m) => ({
        id: m.id,
        date: m.date,
        purpose: m.purpose,
        miles: Number(m.miles),
        rate: Math.round(averageRate * 100) / 100,
        amount: m.isBusiness ? Math.round(Number(m.miles) * averageRate * 100) / 100 : 0,
        taxYear: m.taxYear,
      })));
    }
    case "/assistant": {
      // 30 questions a minute per person, counted in the database (as the API server's limit).
      const limit = await sb.rpc("consume_rate_limit", { p_bucket: "assistant" });
      if (limit.error) {
        const status = /^PT\d{3}$/.test(limit.error.code ?? "") ? Number(limit.error.code!.slice(2)) : 500;
        throw new HttpError(status, limit.error.hint || "server_error", status === 500 ? "Something went wrong. Please try again." : limit.error.message);
      }
      const parsed = AssistantQuestion.safeParse(await readJson(req));
      if (!parsed.success) throw new HttpError(400, "validation_error", "Some details need attention", parsed.error.flatten());
      return json(req, 200, await answerQuestion(src, business, parsed.data.question));
    }
  }
  throw new HttpError(404, "not_found", "Not found");
});
