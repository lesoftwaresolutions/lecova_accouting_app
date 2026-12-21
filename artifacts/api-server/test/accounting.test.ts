import { describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { auditLogTable, db } from "@workspace/db";
import { newUser } from "./helpers";
import { toPence, penceToDb } from "../src/lib/money";
import { taxYearForDate, periodForBusiness, selfAssessmentDeadline, addMonths } from "../src/lib/periods";

describe("money and dates", () => {
  it("does arithmetic in pence without floating point drift", () => {
    expect(toPence("0.10") + toPence("0.20")).toBe(30);
    expect(toPence("1234.5")).toBe(123450);
    expect(toPence("-12.05")).toBe(-1205);
    expect(penceToDb(-1205)).toBe("-12.05");
    expect(penceToDb(7)).toBe("0.07");
  });

  it("uses the 6 April UK tax year boundary", () => {
    expect(taxYearForDate("2026-04-05")).toBe("2025-26");
    expect(taxYearForDate("2026-04-06")).toBe("2026-27");
    expect(selfAssessmentDeadline("2025-26")).toBe("2027-01-31");
    expect(addMonths("2025-01-31", 1)).toBe("2025-02-28");
  });

  it("uses the company financial year for limited companies", () => {
    const p = periodForBusiness({ type: "limited_company", financialYearStartMonth: 1, financialYearStartDay: 1 }, "2026-05-10");
    expect(p).toMatchObject({ from: "2026-01-01", to: "2026-12-31", taxYear: null });
  });
});

describe("transactions", () => {
  it("creates records with the correct tax year, validates input and audits", async () => {
    const u = await newUser();
    const bad = await u.post("/api/transactions").send({ kind: "expense", date: "2025-02-30", description: "", category: "Travel", amount: -5 });
    expect(bad.status).toBe(400);
    const tooPrecise = await u.post("/api/transactions").send({ kind: "expense", date: "2025-05-01", description: "x", category: "Travel", amount: 1.234 });
    expect(tooPrecise.status).toBe(400);
    const vatTooBig = await u.post("/api/transactions").send({ kind: "expense", date: "2025-05-01", description: "x", category: "Travel", amount: 10, vatAmount: 11 });
    expect(vatTooBig.status).toBe(400);
    const ok = await u.post("/api/transactions").send({ kind: "expense", date: "2026-04-05", description: "Phone bill", category: "Phone, internet & office costs", amount: 30.1, vatAmount: 5.02 });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ taxYear: "2025-26", amount: 30.1, vatAmount: 5.02, netAmount: 25.08, allowable: true });
    const audits = await db.select().from(auditLogTable).where(eq(auditLogTable.entityId, ok.body.id));
    expect(audits.map((a) => a.action)).toContain("transaction.create");
  });

  it("a retried save with the same clientRef never creates a duplicate", async () => {
    const u = await newUser();
    const body = { kind: "income", date: "2025-07-01", description: "Job", category: "Sales", amount: 120, clientRef: "client-ref-abc-123" };
    const [a, b, c] = await Promise.all([u.post("/api/transactions").send(body), u.post("/api/transactions").send(body), u.post("/api/transactions").send(body)]);
    const ids = new Set([a.body.id, b.body.id, c.body.id]);
    expect(ids.size).toBe(1);
    expect((await u.get("/api/transactions")).body).toHaveLength(1);
  });

  it("warns about a likely duplicate and saves only when confirmed", async () => {
    const u = await newUser();
    const body = { kind: "expense", date: "2025-07-01", description: "Fuel", category: "Vehicle fuel and charging", amount: 45 };
    expect((await u.post("/api/transactions").send(body)).status).toBe(201);
    const dupe = await u.post("/api/transactions").send({ ...body, date: "2025-07-02" });
    expect(dupe.status).toBe(409);
    expect(dupe.body.error).toBe("possible_duplicate");
    expect(dupe.body.details.matches).toHaveLength(1);
    expect((await u.post("/api/transactions").send({ ...body, date: "2025-07-02", confirmDuplicate: true })).status).toBe(201);
  });

  it("profit and loss applies allowable flags, business-use % and soft deletes", async () => {
    const u = await newUser();
    await u.post("/api/transactions").send({ kind: "income", date: "2025-05-10", description: "Sales", category: "Sales", amount: 1000 });
    await u.post("/api/transactions").send({ kind: "income", date: "2025-05-11", description: "Savings transfer", category: "Not business income", amount: 500 });
    await u.post("/api/transactions").send({ kind: "expense", date: "2025-05-12", description: "Phone", category: "Phone, internet & office costs", amount: 40, businessUsePercent: 50 });
    await u.post("/api/transactions").send({ kind: "expense", date: "2025-05-13", description: "Client lunch", category: "Business entertainment", amount: 60 });
    const del = await u.post("/api/transactions").send({ kind: "expense", date: "2025-05-14", description: "Mistake", category: "Travel", amount: 999 });
    expect((await u.del(`/api/transactions/${del.body.id}`)).status).toBe(204);
    const pnl = await u.get("/api/reports/profit-and-loss?taxYear=2025-26");
    expect(pnl.status).toBe(200);
    expect(pnl.body.totalIncome).toBe(1000);
    expect(pnl.body.totalAllowableExpenses).toBe(20);
    expect(pnl.body.disallowedExpenses).toBe(80);
    expect(pnl.body.netProfit).toBe(980);
    expect(pnl.body.notes.join(" ")).toMatch(/not business income/);
    const cash = await u.get("/api/reports/cash-flow?from=2025-05-01&to=2025-05-31");
    expect(cash.body.totalIn).toBe(1500);
    expect(cash.body.totalOut).toBe(100);
  });

  it("VAT-registered businesses report net of VAT", async () => {
    const u = await newUser("sole_trader", { vatRegistered: true, vatNumber: "GB123456789" });
    await u.post("/api/transactions").send({ kind: "income", date: "2025-05-10", description: "Sale", category: "Sales", amount: 120, vatAmount: 20 });
    await u.post("/api/transactions").send({ kind: "expense", date: "2025-05-10", description: "Tools", category: "Equipment and delivery gear", amount: 60, vatAmount: 10 });
    const pnl = await u.get("/api/reports/profit-and-loss?taxYear=2025-26");
    expect(pnl.body.totalIncome).toBe(100);
    expect(pnl.body.totalAllowableExpenses).toBe(50);
  });

  it("tax summary estimates income tax and Class 4 NI for sole traders, clearly labelled", async () => {
    const u = await newUser();
    await u.post("/api/transactions").send({ kind: "income", date: "2025-06-01", description: "Sales", category: "Sales", amount: 30000 });
    const s = await u.get("/api/reports/tax-summary?taxYear=2025-26");
    expect(s.body.netProfit).toBe(30000);
    // (30000-12570)*20% = 3486; Class 4 (30000-12570)*6% = 1045.80
    expect(s.body.estimate.lines.find((l: { label: string }) => /Income tax/.test(l.label)).amount).toBe(3486);
    expect(s.body.estimate.lines.find((l: { label: string }) => /Class 4/.test(l.label)).amount).toBe(1045.8);
    expect(s.body.filingDeadline).toBe("2027-01-31");
    expect(s.body.disclaimer).toMatch(/does not submit anything to HMRC/);
  });

  it("limited companies get a corporation tax estimate and no Self Assessment deadline", async () => {
    const u = await newUser("limited_company", { financialYearStartMonth: 4, financialYearStartDay: 1 });
    await u.post("/api/transactions").send({ kind: "income", date: "2025-06-01", description: "Sales", category: "Sales", amount: 100000 });
    const s = await u.get("/api/reports/tax-summary?taxYear=2025-26");
    expect(s.body.businessType).toBe("limited_company");
    expect(s.body.filingDeadline).toBeNull();
    // Marginal relief: 100000*25% - (250000-100000)*3/200 = 22750
    expect(s.body.estimate.total).toBe(22750);
  });

  it("original endpoints keep their response shapes, scoped to the user", async () => {
    const u = await newUser();
    await u.post("/api/transactions").send({ kind: "income", date: new Date().toISOString().slice(0, 10), description: "Today", category: "Sales", amount: 10 });
    const d = await u.get("/api/dashboard");
    expect(d.status).toBe(200);
    expect(d.body).toHaveProperty("turnover");
    expect(d.body).toHaveProperty("recentActivity");
    const sa = await u.get("/api/self-assessment/2025-26");
    expect(sa.status).toBe(200);
    expect(sa.body.boxMappings).toHaveLength(3);
    const m = await u.post("/api/mileage").send({ date: "2025-07-01", purpose: "Client", miles: 10, taxYear: "2025-26" });
    expect(m.status).toBe(201);
    expect((await u.get("/api/mileage?taxYear=2025-26")).body).toHaveLength(1);
  });

  it("recurring items are generated only on request and only once", async () => {
    const u = await newUser();
    const start = addMonths(new Date().toISOString().slice(0, 10), -2);
    const rule = await u.post("/api/recurring").send({ kind: "expense", description: "Phone contract", category: "Phone, internet & office costs", amount: 15, frequency: "monthly", startDate: start });
    expect(rule.status).toBe(201);
    expect((await u.get("/api/transactions")).body).toHaveLength(0);
    const run1 = await u.post("/api/recurring/run");
    expect(run1.body.created.length).toBeGreaterThanOrEqual(2);
    const run2 = await u.post("/api/recurring/run");
    expect(run2.body.created).toHaveLength(0);
  });
});
