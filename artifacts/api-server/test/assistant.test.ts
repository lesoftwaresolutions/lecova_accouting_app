import { describe, expect, it } from "vitest";
import { newUser, todayISO } from "./helpers";

describe("accounting assistant", () => {
  it("answers from the user's own confirmed records, with the date range, and never changes data", async () => {
    const u = await newUser();
    const today = todayISO();
    await u.post("/api/transactions").send({ kind: "income", date: today, description: "Job", category: "Sales", amount: 250 });
    await u.post("/api/transactions").send({ kind: "expense", date: today, description: "Shell fuel", category: "Vehicle fuel and charging", amount: 40 });
    const before = (await u.get("/api/transactions")).body.length;

    const income = (await u.post("/api/assistant/ask").send({ question: "How much income did I record this month?" })).body;
    expect(income.intent).toBe("income");
    expect(income.figures[0]).toMatchObject({ amount: 250, status: "confirmed" });
    expect(income.period.label).toMatch(/this month/);

    const fuel = (await u.post("/api/assistant/ask").send({ question: "How much did I spend on fuel?" })).body;
    expect(fuel.figures[0].amount).toBe(40);

    const summary = (await u.post("/api/assistant/ask").send({ question: "Summarise my business performance" })).body;
    expect(summary.figures.find((f: any) => f.label === "Profit").status).toBe("estimate");

    const top = (await u.post("/api/assistant/ask").send({ question: "What were my biggest expenses?" })).body;
    expect(top.answer).toMatch(/Vehicle fuel and charging/);

    const compare = (await u.post("/api/assistant/ask").send({ question: "Compare this month with last month" })).body;
    expect(compare.intent).toBe("compare_months");

    expect((await u.get("/api/transactions")).body.length).toBe(before);
  });

  it("lists overdue invoices and delivery earnings", async () => {
    const u = await newUser();
    const inv = (await u.post("/api/invoices").send({ customerName: "Late Payer", issueDate: "2024-01-01", dueDate: "2024-01-31", lineItems: [{ description: "Work", quantity: 1, unitPrice: 99 }] })).body;
    await u.post(`/api/invoices/${inv.id}/mark-sent`);
    const overdue = (await u.post("/api/assistant/ask").send({ question: "Which invoices are overdue?" })).body;
    expect(overdue.answer).toMatch(/INV-0001/);
    expect(overdue.figures[0].amount).toBe(99);

    const today = todayISO();
    await u.post("/api/platform-earnings").send({ platform: "uber_eats", periodStart: today, periodEnd: today, grossEarnings: 100, tips: 10, fees: 5, payout: 105 });
    const delivery = (await u.post("/api/assistant/ask").send({ question: "What were my delivery earnings this year?" })).body;
    expect(delivery.intent).toBe("delivery_earnings");
    expect(delivery.figures[0].amount).toBe(100);
    expect(delivery.figures[1].amount).toBe(10);
  });

  it("does not claim to file returns, does not guess, and reports missing data", async () => {
    const u = await newUser();
    const filing = (await u.post("/api/assistant/ask").send({ question: "Can you submit my tax return to HMRC?" })).body;
    expect(filing.answer).toMatch(/does not submit/);
    const unknown = (await u.post("/api/assistant/ask").send({ question: "What is the weather tomorrow?" })).body;
    expect(unknown.supported).toBe(false);
    expect(unknown.figures).toEqual([]);
    const empty = (await u.post("/api/assistant/ask").send({ question: "How much income did I make last month?" })).body;
    expect(empty.answer).toMatch(/couldn't find any confirmed records/);
  });
});

describe("period parsing", () => {
  it("honours an explicit year after a month name", async () => {
    const { resolvePeriod } = await import("../src/services/assistant");
    const biz = { type: "sole_trader", financialYearStartMonth: 4, financialYearStartDay: 6 } as never;
    expect(resolvePeriod("fuel in July 2025?", biz, "2026-12-21")).toMatchObject({ from: "2025-07-01", to: "2025-07-31" });
    expect(resolvePeriod("fuel in july", biz, "2026-12-21")).toMatchObject({ from: "2026-07-01" });
    expect(resolvePeriod("income in december", biz, "2026-06-01")).toMatchObject({ from: "2025-12-01" });
    expect(resolvePeriod("income for the 2024-25 tax year", biz, "2026-12-21")).toMatchObject({ from: "2024-04-06", to: "2025-04-05" });
  });
});
