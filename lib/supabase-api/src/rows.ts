/**
 * Supabase (PostgREST) rows -> the row shapes the API server's code expects
 * (its Drizzle rows): camelCase keys, numeric columns as fixed-scale strings
 * ("12.30"), timestamps as Date. With this, the API server's own DTO and
 * report functions can be reused unchanged, so responses match exactly.
 */
const NUMERIC_SCALE: Record<string, Record<string, number>> = {
  accounting_transactions: { amount: 2, net_amount: 2, vat_amount: 2, vat_rate: 2 },
  invoices: { subtotal: 2, discount: 2, vat_amount: 2, total: 2, amount_paid: 2 },
  mileage_logs: { miles: 2, rate_used: 2, amount_claimed: 2, odometer_start: 1, odometer_end: 1 },
  platform_earnings: { gross_earnings: 2, tips: 2, bonuses: 2, fees: 2, adjustments: 2, refunds_deductions: 2, payout: 2 },
  import_batches: { opening_balance: 2, closing_balance: 2 },
  import_rows: { money_in: 2, money_out: 2, balance: 2, confidence: 2 },
  recurring_rules: { amount: 2 },
  businesses: {},
  vehicles: {},
  clients: {},
  documents: {},
  beta_invites: {},
  profiles: {},
};
const TIMESTAMPS = new Set(["created_at", "updated_at", "deleted_at", "imported_at", "accepted_at", "last_seen_at", "generated_at"]);

export const camel = (key: string) => key.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
export const snake = (key: string) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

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

/** camelCase input -> snake_case columns, dropping undefined (not sent = unchanged). */
export function toColumns(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input)) if (value !== undefined) out[snake(key)] = value;
  return out;
}

/** A raw row as JSON would show it (Date -> ISO string), for responses that return rows as-is. */
export function plain(row: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(row));
}
