import { describe, expect, it } from "vitest";
import type { Business, Mileage, Vehicle } from "@workspace/db";
import { mileageSummaryFromLedger } from "../src/services/ledger-core";

// Pure test: no database. The Supabase "reports" function and the API server
// read rows in different orders, so the figures must not depend on order.
const business = { id: "b", type: "sole_trader", vatRegistered: false } as unknown as Business;
const vehicles = [
  { id: "v2", name: "Van", type: "van", claimMethod: "simplified_mileage", businessUsePercent: 100 },
  { id: "v1", name: "Car", type: "car", claimMethod: "simplified_mileage", businessUsePercent: 100 },
] as unknown as Vehicle[];

function journeys(): Mileage[] {
  const out: Mileage[] = [];
  for (let i = 0; i < 400; i++) {
    out.push({
      id: `j${i}`,
      date: "2025-06-01",
      taxYear: "2025-26",
      miles: (((i * 37) % 6000) / 100 + 0.05).toFixed(2),
      isBusiness: i % 11 !== 0,
      vehicleId: i % 3 === 0 ? "v1" : i % 3 === 1 ? "v2" : null,
    } as unknown as Mileage);
  }
  return out;
}

function shuffled<T>(items: T[], seed: number): T[] {
  const a = [...items];
  let s = seed;
  for (let i = a.length - 1; i > 0; i--) {
    s = (s * 1103515245 + 12345) % 2147483648;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

describe("mileage summary", () => {
  it("gives the same figures whatever order the rows arrive in", () => {
    const base = mileageSummaryFromLedger(business, "2025-26", { transactions: [], platform: [], journeys: journeys(), vehicles });
    for (const seed of [1, 2, 3, 42, 99]) {
      const again = mileageSummaryFromLedger(business, "2025-26", {
        transactions: [],
        platform: [],
        journeys: shuffled(journeys(), seed),
        vehicles: shuffled(vehicles, seed),
      });
      expect(again).toEqual(base);
    }
    expect(base.lines.map((l) => l.vehicleName)).toEqual(["Car", "Van", "No vehicle linked"]);
  });

  it("adds miles exactly", () => {
    const js = Array.from({ length: 10 }, (_, i) => ({ id: `x${i}`, date: "2025-06-01", taxYear: "2025-26", miles: "0.10", isBusiness: true, vehicleId: "v1" })) as unknown as Mileage[];
    const s = mileageSummaryFromLedger(business, "2025-26", { transactions: [], platform: [], journeys: js, vehicles });
    expect(s.businessMiles).toBe(1);
    expect(s.lines[0].businessMiles).toBe(1);
  });
});
