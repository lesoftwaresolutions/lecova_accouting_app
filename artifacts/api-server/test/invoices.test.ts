import { describe, expect, it } from "vitest";
import { newUser } from "./helpers";

const invoice = {
  customerName: "Acme Ltd",
  customerEmail: "accounts@acme.test",
  issueDate: "2025-09-01",
  dueDate: "2025-09-15",
  lineItems: [
    { description: "Delivery runs", quantity: 3, unitPrice: 33.33, vatRate: 20 },
    { description: "Waiting time", quantity: 1, unitPrice: 10, vatRate: 0 },
  ],
  discount: 0,
  notes: "Thank you",
};

describe("invoices", () => {
  it("calculates totals in pence and numbers invoices uniquely per business", async () => {
    const u = await newUser();
    const a = await u.post("/api/invoices").send(invoice);
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ invoiceNumber: "INV-0001", subtotal: 109.99, vatAmount: 20, total: 129.99, status: "draft" });
    const b = await u.post("/api/invoices").send(invoice);
    expect(b.body.invoiceNumber).toBe("INV-0002");
    const other = await newUser();
    expect((await other.post("/api/invoices").send(invoice)).body.invoiceNumber).toBe("INV-0001");
  });

  it("never issues the same number twice under concurrent creation", async () => {
    const u = await newUser();
    const results = await Promise.all(Array.from({ length: 12 }, () => u.post("/api/invoices").send(invoice)));
    expect(results.every((r) => r.status === 201)).toBe(true);
    const numbers = results.map((r) => r.body.invoiceNumber);
    expect(new Set(numbers).size).toBe(12);
  });

  it("duplicating creates a new draft with a new number and leaves the original untouched", async () => {
    const u = await newUser();
    const original = (await u.post("/api/invoices").send(invoice)).body;
    await u.post(`/api/invoices/${original.id}/mark-sent`);
    const before = (await u.get(`/api/invoices/${original.id}`)).body;
    const copy = await u.post(`/api/invoices/${original.id}/duplicate`);
    expect(copy.status).toBe(201);
    expect(copy.body.id).not.toBe(original.id);
    expect(copy.body.invoiceNumber).not.toBe(original.invoiceNumber);
    expect(copy.body.status).toBe("draft");
    expect(copy.body.amountPaid).toBe(0);
    expect(copy.body.duplicatedFromId).toBe(original.id);
    expect(copy.body.lineItems).toEqual(original.lineItems);
    const after = (await u.get(`/api/invoices/${original.id}`)).body;
    expect(after).toEqual(before);
    expect(after.status).toBe("sent");
  });

  it("records payments as income once and locks paid invoices", async () => {
    const u = await newUser();
    const inv = (await u.post("/api/invoices").send({ ...invoice, dueDate: "2099-01-31" })).body;
    await u.post(`/api/invoices/${inv.id}/mark-sent`);
    const part = await u.post(`/api/invoices/${inv.id}/payments`).send({ paidAt: "2025-09-10", amount: 29.99 });
    expect(part.body.displayStatus).toBe("part_paid");
    const tooMuch = await u.post(`/api/invoices/${inv.id}/payments`).send({ paidAt: "2025-09-11", amount: 500 });
    expect(tooMuch.status).toBe(400);
    const rest = await u.post(`/api/invoices/${inv.id}/payments`).send({ paidAt: "2025-09-12" });
    expect(rest.body.status).toBe("paid");
    const income = (await u.get("/api/transactions?kind=income")).body;
    expect(income.reduce((s: number, t: { amount: number }) => s + t.amount, 0)).toBeCloseTo(129.99, 2);
    expect((await u.patch(`/api/invoices/${inv.id}`).send({ notes: "changed" })).status).toBe(409);
    expect((await u.post(`/api/invoices/${inv.id}/void`)).status).toBe(409);
  });

  it("shows overdue invoices and produces a PDF", async () => {
    const u = await newUser();
    const inv = (await u.post("/api/invoices").send({ ...invoice, issueDate: "2024-01-01", dueDate: "2024-01-31" })).body;
    await u.post(`/api/invoices/${inv.id}/mark-sent`);
    expect((await u.get(`/api/invoices/${inv.id}`)).body.displayStatus).toBe("overdue");
    const pdf = await u.get(`/api/invoices/${inv.id}/pdf`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe("%PDF");
  });

  it("rejects invalid invoices", async () => {
    const u = await newUser();
    expect((await u.post("/api/invoices").send({ ...invoice, lineItems: [] })).status).toBe(400);
    expect((await u.post("/api/invoices").send({ ...invoice, dueDate: "2025-08-01" })).status).toBe(400);
    expect((await u.post("/api/invoices").send({ ...invoice, discount: 1000 })).status).toBe(400);
  });
});
