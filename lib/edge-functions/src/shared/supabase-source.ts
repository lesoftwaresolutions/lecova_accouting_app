/**
 * Reads the ledger from Supabase as the signed-in user, so Row Level Security
 * decides what is visible. Rows are converted to the shapes the shared engine
 * expects (the API server's Drizzle rows): camelCase keys, numeric columns as
 * fixed-scale strings, timestamps as Date.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Business, Invoice, Transaction } from "@workspace/db";
import type { Ledger, LedgerSource } from "../../../../artifacts/api-server/src/services/ledger-core";
import { HttpError } from "./http";

const NUMERIC_SCALE: Record<string, Record<string, number>> = {
  accounting_transactions: { amount: 2, net_amount: 2, vat_amount: 2, vat_rate: 2 },
  invoices: { subtotal: 2, discount: 2, vat_amount: 2, total: 2, amount_paid: 2 },
  mileage_logs: { miles: 2, rate_used: 2, amount_claimed: 2, odometer_start: 1, odometer_end: 1 },
  platform_earnings: { gross_earnings: 2, tips: 2, bonuses: 2, fees: 2, adjustments: 2, refunds_deductions: 2, payout: 2 },
  businesses: {},
  vehicles: {},
};
const TIMESTAMPS = new Set(["created_at", "updated_at", "deleted_at", "imported_at", "accepted_at", "last_seen_at", "generated_at"]);

const camel = (key: string) => key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

export function toRow<T>(table: string, row: Record<string, unknown>): T {
  const scales = NUMERIC_SCALE[table] ?? {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    let v = value;
    if (v !== null && v !== undefined) {
      if (key in scales) v = typeof v === "number" ? v.toFixed(scales[key]) : String(v);
      else if (TIMESTAMPS.has(key)) v = new Date(String(v));
    }
    out[camel(key)] = v;
  }
  return out as T;
}

const PAGE = 1000; // PostgREST's max_rows

function fail(error: { message: string; code?: string } | null): never {
  console.error("query failed", error?.code, error?.message);
  throw new HttpError(500, "server_error", "Could not load your records. Please try again.");
}

/** Builds a fresh query for each page; ordering must be stable so pages do not overlap. */
async function all<T>(table: string, build: () => any): Promise<T[]> {
  const rows: T[] = [];
  for (let start = 0; ; start += PAGE) {
    const { data, error } = await build().range(start, start + PAGE - 1);
    if (error) fail(error);
    for (const r of data ?? []) rows.push(toRow<T>(table, r));
    if (!data || data.length < PAGE) return rows;
  }
}

export function supabaseLedgerSource(sb: SupabaseClient): LedgerSource {
  return {
    async loadLedger(businessId, from, to): Promise<Ledger> {
      const [transactions, platform, journeys, vehicles] = await Promise.all([
        all<Transaction>("accounting_transactions", () =>
          sb.from("accounting_transactions").select("*").eq("business_id", businessId).gte("date", from).lte("date", to)
            .is("deleted_at", null).order("date", { ascending: false }).order("id")),
        all<Ledger["platform"][number]>("platform_earnings", () =>
          sb.from("platform_earnings").select("*").eq("business_id", businessId).gte("period_end", from).lte("period_end", to)
            .is("deleted_at", null).order("id")),
        all<Ledger["journeys"][number]>("mileage_logs", () =>
          sb.from("mileage_logs").select("*").eq("business_id", businessId).gte("date", from).lte("date", to)
            .is("deleted_at", null).order("id")),
        all<Ledger["vehicles"][number]>("vehicles", () => sb.from("vehicles").select("*").eq("business_id", businessId).order("id")),
      ]);
      return { transactions, platform, journeys, vehicles };
    },
    openInvoices: (businessId) =>
      all<Invoice>("invoices", () => sb.from("invoices").select("*").eq("business_id", businessId).eq("status", "sent").order("id")),
    async recentTransactions(businessId, limit) {
      const { data, error } = await sb.from("accounting_transactions").select("*").eq("business_id", businessId).is("deleted_at", null)
        .order("date", { ascending: false }).order("created_at", { ascending: false }).limit(limit);
      if (error) fail(error);
      return (data ?? []).map((r) => toRow<Transaction>("accounting_transactions", r));
    },
    async pendingReview(businessId) {
      const [docs, rows] = await Promise.all([
        sb.from("documents").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("status", "needs_review").is("deleted_at", null),
        sb.from("import_rows").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("decision", "pending"),
      ]);
      if (docs.error) fail(docs.error);
      if (rows.error) fail(rows.error);
      return { documents: docs.count ?? 0, importRows: rows.count ?? 0 };
    },
  };
}

/**
 * The business the request is about: the one named in X-Business-Id, or the
 * user's first business, exactly as the API server chooses it. Membership is
 * read through RLS, so a business the user does not belong to is "not found".
 */
export async function resolveBusiness(sb: SupabaseClient, userId: string, requested: string | null): Promise<{ business: Business; role: string }> {
  if (requested && !/^[0-9a-f-]{36}$/i.test(requested)) throw new HttpError(400, "bad_business", "Invalid business id.");
  let q = sb.from("business_members").select("role, business:businesses(*)").eq("profile_id", userId);
  if (requested) q = q.eq("business_id", requested);
  const { data, error } = await q;
  if (error) fail(error);
  const found = (data ?? [])
    .filter((m: any) => m.business)
    .map((m: any) => ({ role: m.role as string, business: toRow<Business>("businesses", m.business) }))
    .sort((a, b) => (a.business.createdAt?.getTime() ?? 0) - (b.business.createdAt?.getTime() ?? 0));
  if (found.length === 0) {
    if (requested) throw new HttpError(404, "not_found", "Business not found");
    throw new HttpError(409, "needs_onboarding", "Set up your business details to start.");
  }
  return found[0];
}
