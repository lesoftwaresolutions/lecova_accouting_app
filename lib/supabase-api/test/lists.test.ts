/**
 * Cross-check (stage 7): the fixed lists and rules that live in BOTH the
 * database (Supabase migrations) and the shared code (lib/contracts,
 * lib/doc-parsing) must agree, so neither side drifts.
 * Read-only queries against the LOCAL Supabase database.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  BUSINESS_TYPES,
  BusinessInput,
  ContactInput,
  DOCUMENT_KINDS,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  ImportRowsDecisionInput,
  PAYMENT_METHODS,
  PLATFORMS,
  PlatformEarningInput,
  RecurringInput,
  TransactionInput,
  VEHICLE_TYPES,
  VehicleInput,
} from "@workspace/contracts";
import { looksLikePlatformIncome } from "@workspace/doc-parsing";
import { defaultAllowable } from "@workspace/accounting-core/categories";

const DB = process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
if (!/@(127\.0\.0\.1|localhost):/.test(DB)) throw new Error("The list cross-check only reads a LOCAL Supabase database.");
let client: pg.Client;

beforeAll(async () => {
  client = new pg.Client({ connectionString: DB });
  await client.connect();
});
afterAll(async () => {
  await client?.end();
});

/** Values allowed by a CHECK (col = ANY (ARRAY[...])) constraint. */
async function checkList(name: string): Promise<string[]> {
  const { rows } = await client.query<{ def: string }>(
    "select pg_get_constraintdef(oid) as def from pg_constraint where conname = $1 and connamespace = 'public'::regnamespace",
    [name],
  );
  expect(rows, `constraint ${name} exists`).toHaveLength(1);
  return [...rows[0].def.matchAll(/'([^']+)'::text/g)].map((m) => m[1]).sort();
}

/** The options of a zod enum field, through .default()/.optional()/.nullable(). */
function enumOf(schema: unknown, field: string): string[] {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const unwrap = (s: any): any => {
    for (let i = 0; i < 8 && s; i++) {
      if (Array.isArray(s.options)) return s;
      if (s.shape && field in s.shape) s = s.shape[field];
      else s = s._def?.innerType ?? s._def?.schema ?? s._def?.in ?? s.def?.innerType ?? s.def?.in;
    }
    return s;
  };
  const e = unwrap(schema);
  if (!e || !Array.isArray(e.options)) throw new Error(`no enum at ${field}`);
  return [...e.options].sort();
}

const values = (list: readonly ({ value: string } | string)[]) => list.map((x) => (typeof x === "string" ? x : x.value)).sort();

describe("database lists match lib/contracts", () => {
  const cases: [string, string, () => string[]][] = [
    ["platform_earnings_platform_check", "PLATFORMS", () => values(PLATFORMS)],
    ["platform_earnings_platform_check", "PlatformEarningInput.platform", () => enumOf(PlatformEarningInput, "platform")],
    ["vehicles_type_check", "VEHICLE_TYPES", () => values(VEHICLE_TYPES)],
    ["vehicles_type_check", "VehicleInput.type", () => enumOf(VehicleInput, "type")],
    ["vehicles_claim_method_check", "VehicleInput.claimMethod", () => enumOf(VehicleInput, "claimMethod")],
    ["businesses_type_check", "BUSINESS_TYPES", () => values(BUSINESS_TYPES)],
    ["businesses_type_check", "BusinessInput.type", () => enumOf(BusinessInput, "type")],
    ["businesses_tax_region_check", "BusinessInput.taxRegion", () => enumOf(BusinessInput, "taxRegion")],
    ["documents_kind_check", "DOCUMENT_KINDS", () => values(DOCUMENT_KINDS)],
    ["transactions_payment_method_check", "PAYMENT_METHODS", () => values(PAYMENT_METHODS)],
    ["transactions_kind_check", "TransactionInput.kind", () => enumOf(TransactionInput, "kind")],
    ["clients_kind_check", "ContactInput.kind", () => enumOf(ContactInput, "kind")],
    ["recurring_rules_frequency_check", "RecurringInput.frequency", () => enumOf(RecurringInput, "frequency")],
    ["recurring_rules_kind_check", "RecurringInput.kind", () => enumOf(RecurringInput, "kind")],
  ];
  for (const [constraint, label, list] of cases) {
    it(`${constraint} = ${label}`, async () => {
      expect(await checkList(constraint)).toEqual(list());
    });
  }

  it("import_rows_decision_check = ImportRowsDecisionInput rows[].decision", async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const row = (ImportRowsDecisionInput as any).shape.rows;
    const element = row.element ?? row._def?.type ?? row.def?.element;
    expect(await checkList("import_rows_decision_check")).toEqual(enumOf(element, "decision"));
  });
});

describe("database rules match the shared code", () => {
  it("private.default_allowable = defaultAllowable for every category", async () => {
    const names = [...EXPENSE_CATEGORIES.map((c) => c.value), ...INCOME_CATEGORIES, "Something new", "", "business entertainment"];
    const { rows } = await client.query<{ name: string; allowable: boolean }>(
      "select n as name, private.default_allowable(n) as allowable from unnest($1::text[]) as n",
      [names],
    );
    const mismatches = rows.filter((r) => r.allowable !== defaultAllowable(r.name));
    expect(mismatches).toEqual([]);
  });

  it("private.looks_like_platform_income = looksLikePlatformIncome", async () => {
    const samples = [
      "UBER EATS PAYOUT", "Uber BV", "UBER PORTIER B.V.", "uber payments uk", "UBER TRIP", "Ubereats",
      "DELIVEROO PAYMENT", "ROOFOODS LTD", "JUST EAT", "JUSTEAT.CO.UK", "Takeaway.com", "STUART DELIVERY",
      "GOPHR", "AMAZON FLEX", "Evri courier", "DPD GROUP", "YODEL", "Beelivery", "Gorillas", "Getir", "Snappy Shopper",
      "TESCO STORES", "SHELL FUEL", "Supersnappy", "amazon prime", "stuartson ltd", "DPDX", "salary", "",
    ];
    const { rows } = await client.query<{ text: string; hit: boolean }>(
      "select t as text, private.looks_like_platform_income(t) as hit from unnest($1::text[]) as t",
      [samples],
    );
    const mismatches = rows.filter((r) => r.hit !== looksLikePlatformIncome(r.text)).map((r) => `${r.text}: db ${r.hit}`);
    expect(mismatches).toEqual([]);
  });
});
