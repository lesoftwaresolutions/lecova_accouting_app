import { describe, expect, it } from "vitest";
import { estimateMileageClaims } from "../src/lib/tax-rules";
import { newUser } from "./helpers";

const line = (type: any, miles: number, claimMethod: any = "simplified_mileage") => ({
  vehicleId: type,
  vehicleName: type,
  vehicleType: type,
  claimMethod,
  businessMiles: miles,
});

describe("mileage tax rules", () => {
  it("uses 45p/25p for cars and vans up to 2025-26, and 55p/25p from 2026-27", () => {
    const y25 = estimateMileageClaims("sole_trader", "2025-26", [line("car", 12000)]);
    expect(y25.lines[0].estimatedClaimPence).toBe(10000 * 45 + 2000 * 25);
    const y26 = estimateMileageClaims("sole_trader", "2026-27", [line("electric_van", 12000)]);
    expect(y26.lines[0].estimatedClaimPence).toBe(10000 * 55 + 2000 * 25);
  });

  it("shares the 10,000-mile band across all cars and vans", () => {
    const r = estimateMileageClaims("sole_trader", "2025-26", [line("car", 8000), line("van", 4000)]);
    expect(r.lines[0].estimatedClaimPence).toBe(8000 * 45);
    expect(r.lines[1].estimatedClaimPence).toBe(2000 * 45 + 2000 * 25);
  });

  it("uses 24p for motorcycles and scooters", () => {
    const r = estimateMileageClaims("sole_trader", "2025-26", [line("motorcycle", 100), line("scooter", 100)]);
    expect(r.lines.map((l) => l.estimatedClaimPence)).toEqual([2400, 2400]);
  });

  it("does NOT give self-employed bicycle or e-bike riders a simplified mileage deduction", () => {
    const r = estimateMileageClaims("sole_trader", "2025-26", [line("bicycle", 1000), line("e_bicycle", 1000)]);
    expect(r.lines.every((l) => !l.claimable && l.estimatedClaimPence === 0)).toBe(true);
    expect(r.lines[0].explanation).toMatch(/not bicycles/);
  });

  it("shows the 20p AMAP rate for company bicycle journeys, labelled as reimbursement", () => {
    const r = estimateMileageClaims("limited_company", "2025-26", [line("bicycle", 100)]);
    expect(r.lines[0]).toMatchObject({ estimatedClaimPence: 2000, method: "amap" });
  });

  it("adds no mileage rate for vehicles claiming actual costs, and flags unconfirmed future years", () => {
    expect(estimateMileageClaims("sole_trader", "2025-26", [line("car", 100, "actual_costs")]).lines[0].estimatedClaimPence).toBe(0);
    expect(estimateMileageClaims("sole_trader", "2027-28", [line("car", 100)]).notes.join(" ")).toMatch(/not been confirmed/);
  });
});

describe("vehicles, journeys and reports", () => {
  it("calculates miles from odometer readings and keeps private miles out of the claim", async () => {
    const u = await newUser();
    const car = (await u.post("/api/vehicles").send({ name: "Van", type: "van", claimMethod: "simplified_mileage" })).body;
    const j = await u.post("/api/journeys").send({ date: "2025-08-01", purpose: "Deliveries", vehicleId: car.id, odometerStart: 1000, odometerEnd: 1100.5 });
    expect(j.status).toBe(201);
    expect(j.body.miles).toBe(100.5);
    await u.post("/api/journeys").send({ date: "2025-08-02", purpose: "Holiday", vehicleId: car.id, miles: 300, isBusiness: false });
    const s = await u.get("/api/mileage/summary?taxYear=2025-26");
    expect(s.body.businessMiles).toBe(100.5);
    expect(s.body.privateMiles).toBe(300);
    expect(s.body.estimatedClaim).toBe(45.23);
  });

  it("does not let fuel be claimed twice for a vehicle on simplified mileage", async () => {
    const u = await newUser();
    const car = (await u.post("/api/vehicles").send({ name: "Car", type: "car", claimMethod: "simplified_mileage" })).body;
    await u.post("/api/journeys").send({ date: "2025-08-01", purpose: "Client", vehicleId: car.id, miles: 100 });
    await u.post("/api/transactions").send({ kind: "expense", date: "2025-08-01", description: "Fuel", category: "Vehicle fuel and charging", amount: 60, vehicleId: car.id });
    await u.post("/api/transactions").send({ kind: "expense", date: "2025-08-01", description: "Parking", category: "Vehicle tax, MOT and parking", amount: 5, vehicleId: car.id });
    const pnl = (await u.get("/api/reports/profit-and-loss?taxYear=2025-26")).body;
    expect(pnl.totalAllowableExpenses).toBe(5);
    expect(pnl.mileageClaimEstimate).toBe(45);
    expect(pnl.notes.join(" ")).toMatch(/avoid claiming twice/);
  });

  it("supports all eight vehicle types", async () => {
    const u = await newUser();
    for (const type of ["bicycle", "e_bicycle", "motorcycle", "scooter", "car", "electric_car", "van", "electric_van"]) {
      expect((await u.post("/api/vehicles").send({ name: type, type })).status).toBe(201);
    }
    expect((await u.post("/api/vehicles").send({ name: "Boat", type: "boat" })).status).toBe(400);
  });
});

describe("delivery platform earnings", () => {
  const statement = {
    platform: "deliveroo",
    periodStart: "2025-07-07",
    periodEnd: "2025-07-13",
    grossEarnings: 400,
    tips: 30,
    bonuses: 20,
    fees: 15,
    adjustments: -5,
    refundsDeductions: 0,
    payout: 430,
    payoutDate: "2025-07-16",
  };

  it("keeps gross, fees and payout separate and prevents double counting with the bank deposit", async () => {
    const u = await newUser();
    const earning = await u.post("/api/platform-earnings").send(statement);
    expect(earning.status).toBe(201);
    expect(earning.body.expectedPayout).toBe(430);
    expect(earning.body.payoutDifference).toBe(0);
    const deposit = await u.post("/api/transactions").send({ kind: "income", date: "2025-07-16", description: "ROOFOODS LTD", category: "Platform earnings", amount: 430 });

    // Before matching, both are counted and LECOVA warns.
    let pnl = (await u.get("/api/reports/profit-and-loss?taxYear=2025-26")).body;
    expect(pnl.totalIncome).toBe(445 + 430);
    expect(pnl.notes.join(" ")).toMatch(/counting the income twice/);

    const matches = (await u.get(`/api/platform-earnings/${earning.body.id}/matches`)).body;
    expect(matches.map((m: { id: string }) => m.id)).toContain(deposit.body.id);
    const rec = await u.post(`/api/platform-earnings/${earning.body.id}/reconcile`).send({ transactionId: deposit.body.id });
    expect(rec.status).toBe(200);

    pnl = (await u.get("/api/reports/profit-and-loss?taxYear=2025-26")).body;
    expect(pnl.totalIncome).toBe(445); // 400 + 30 + 20 - 5
    expect(pnl.expenses.find((e: { label: string }) => e.label === "Platform fees and commissions").amount).toBe(15);
    expect(pnl.netProfit).toBe(430);
    const cash = (await u.get("/api/reports/cash-flow?from=2025-07-01&to=2025-07-31")).body;
    expect(cash.totalIn).toBe(430);

    expect((await u.del(`/api/transactions/${deposit.body.id}`)).status).toBe(400);
    expect((await u.post(`/api/platform-earnings/${earning.body.id}/unreconcile`)).status).toBe(200);
    pnl = (await u.get("/api/reports/profit-and-loss?taxYear=2025-26")).body;
    expect(pnl.totalIncome).toBe(875);
  });

  it("refuses to match a deposit of a different amount unless forced, and flags repeated statements", async () => {
    const u = await newUser();
    const earning = (await u.post("/api/platform-earnings").send(statement)).body;
    const deposit = (await u.post("/api/transactions").send({ kind: "income", date: "2025-07-16", description: "Deliveroo", category: "Platform earnings", amount: 429 })).body;
    expect((await u.post(`/api/platform-earnings/${earning.id}/reconcile`).send({ transactionId: deposit.id })).status).toBe(409);
    expect((await u.post("/api/platform-earnings").send(statement)).status).toBe(409);
  });
});
