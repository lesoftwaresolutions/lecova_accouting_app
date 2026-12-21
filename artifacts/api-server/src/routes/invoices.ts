import { Router, type IRouter } from "express";
import { and, desc, eq } from "drizzle-orm";
import { InvoiceInput, InvoicePaymentInput, InvoiceUpdate } from "@workspace/contracts";
import { clientsTable, db, invoicesTable, transactionsTable } from "@workspace/db";
import { audit } from "../lib/audit";
import { invoiceDto } from "../lib/dto";
import { HttpError, badRequest, notFound, paramId, parse, queryString } from "../lib/http";
import { penceToDb, toPence } from "../lib/money";
import { addDays, daysBetween, taxYearForDate, todayISO } from "../lib/periods";
import { ctxOf, requireBusiness } from "../middlewares/auth";
import { allocateInvoiceNumber, calculateInvoice, invoicePdf } from "../services/invoices";
import { invoicePdfFilename } from "../services/invoice-pdf";

const router: IRouter = Router();

async function loadInvoice(businessId: string, id: string) {
  const [row] = await db
    .select()
    .from(invoicesTable)
    .where(and(eq(invoicesTable.id, id), eq(invoicesTable.businessId, businessId)))
    .limit(1);
  if (!row) throw notFound("Invoice");
  return row;
}

async function assertClient(businessId: string, clientId?: string | null) {
  if (!clientId) return;
  const [c] = await db
    .select({ id: clientsTable.id })
    .from(clientsTable)
    .where(and(eq(clientsTable.id, clientId), eq(clientsTable.businessId, businessId)))
    .limit(1);
  if (!c) throw badRequest("That customer was not found");
}

router.get("/invoices", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const rows = await db
    .select()
    .from(invoicesTable)
    .where(eq(invoicesTable.businessId, business.id))
    .orderBy(desc(invoicesTable.issueDate), desc(invoicesTable.invoiceNumber));
  const today = todayISO();
  const status = queryString(req, "status");
  res.json(rows.map((r) => invoiceDto(r, today)).filter((i) => !status || i.displayStatus === status));
});

router.post("/invoices", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const input = parse(InvoiceInput, req.body);
  if (input.dueDate < input.issueDate) throw badRequest("The due date cannot be before the issue date");
  await assertClient(business.id, input.clientId);
  const totals = calculateInvoice(input.lineItems, input.discount);
  const created = await db.transaction(async (tx) => {
    const invoiceNumber = await allocateInvoiceNumber(tx, business);
    const [row] = await tx
      .insert(invoicesTable)
      .values({
        businessId: business.id,
        clientId: input.clientId ?? null,
        invoiceNumber,
        issueDate: input.issueDate,
        dueDate: input.dueDate,
        lineItems: totals.lines,
        subtotal: penceToDb(totals.subtotalPence),
        discount: penceToDb(totals.discountPence),
        vatAmount: penceToDb(totals.vatPence),
        total: penceToDb(totals.totalPence),
        status: "draft",
        notes: input.notes ?? null,
        customerName: input.customerName,
        customerEmail: input.customerEmail || null,
        customerAddress: input.customerAddress ?? null,
      })
      .returning();
    return row;
  });
  await audit(req, "invoice.create", "invoice", created.id, { invoiceNumber: created.invoiceNumber, total: created.total });
  res.status(201).json(invoiceDto(created));
});

router.get("/invoices/:id", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  res.json(invoiceDto(await loadInvoice(business.id, paramId(req))));
});

router.patch("/invoices/:id", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const existing = await loadInvoice(business.id, paramId(req));
  if (existing.status === "paid" || existing.status === "void" || toPence(existing.amountPaid) > 0) {
    throw new HttpError(409, "locked", "Paid, part-paid or void invoices cannot be edited. Duplicate it to make a new draft.");
  }
  const input = parse(InvoiceUpdate, req.body);
  await assertClient(business.id, input.clientId);
  const lines = input.lineItems ?? (existing.lineItems as never);
  const totals = calculateInvoice(lines, input.discount ?? Number(existing.discount));
  const issueDate = input.issueDate ?? existing.issueDate;
  const dueDate = input.dueDate ?? existing.dueDate;
  if (dueDate < issueDate) throw badRequest("The due date cannot be before the issue date");
  const [updated] = await db
    .update(invoicesTable)
    .set({
      clientId: input.clientId !== undefined ? input.clientId : existing.clientId,
      customerName: input.customerName ?? existing.customerName,
      customerEmail: input.customerEmail !== undefined ? input.customerEmail || null : existing.customerEmail,
      customerAddress: input.customerAddress !== undefined ? input.customerAddress : existing.customerAddress,
      issueDate,
      dueDate,
      notes: input.notes !== undefined ? input.notes : existing.notes,
      lineItems: totals.lines,
      subtotal: penceToDb(totals.subtotalPence),
      discount: penceToDb(totals.discountPence),
      vatAmount: penceToDb(totals.vatPence),
      total: penceToDb(totals.totalPence),
      updatedAt: new Date(),
    })
    .where(and(eq(invoicesTable.id, existing.id), eq(invoicesTable.businessId, business.id)))
    .returning();
  await audit(req, "invoice.update", "invoice", existing.id, { before: existing.total, after: updated.total });
  res.json(invoiceDto(updated));
});

/**
 * Duplicate: always a NEW draft with a NEW unique number. The original invoice
 * is read only; nothing about it changes, and nothing is sent.
 */
router.post("/invoices/:id/duplicate", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const source = await loadInvoice(business.id, paramId(req));
  const issueDate = todayISO();
  const term = Math.max(0, daysBetween(source.issueDate, source.dueDate));
  const created = await db.transaction(async (tx) => {
    const invoiceNumber = await allocateInvoiceNumber(tx, business);
    const [row] = await tx
      .insert(invoicesTable)
      .values({
        businessId: business.id,
        clientId: source.clientId,
        invoiceNumber,
        issueDate,
        dueDate: addDays(issueDate, term),
        lineItems: source.lineItems,
        subtotal: source.subtotal,
        discount: source.discount,
        vatAmount: source.vatAmount,
        total: source.total,
        status: "draft",
        amountPaid: "0",
        paidAt: null,
        notes: source.notes,
        currency: source.currency,
        customerName: source.customerName,
        customerEmail: source.customerEmail,
        customerAddress: source.customerAddress,
        duplicatedFromId: source.id,
      })
      .returning();
    return row;
  });
  await audit(req, "invoice.duplicate", "invoice", created.id, { from: source.invoiceNumber, to: created.invoiceNumber });
  res.status(201).json(invoiceDto(created));
});

/** Marks an invoice as issued to the customer. LECOVA does not email it. */
router.post("/invoices/:id/mark-sent", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const inv = await loadInvoice(business.id, paramId(req));
  if (inv.status !== "draft") throw new HttpError(409, "bad_state", "Only draft invoices can be marked as sent.");
  const [updated] = await db
    .update(invoicesTable)
    .set({ status: "sent", updatedAt: new Date() })
    .where(and(eq(invoicesTable.id, inv.id), eq(invoicesTable.businessId, business.id)))
    .returning();
  await audit(req, "invoice.mark_sent", "invoice", inv.id, { invoiceNumber: inv.invoiceNumber });
  res.json(invoiceDto(updated));
});

router.post("/invoices/:id/payments", requireBusiness("write"), async (req, res) => {
  const { business, profile } = ctxOf(req);
  const inv = await loadInvoice(business.id, paramId(req));
  if (inv.status === "void" || inv.status === "paid") throw new HttpError(409, "bad_state", "This invoice is already closed.");
  const input = parse(InvoicePaymentInput, req.body);
  const outstanding = toPence(inv.total) - toPence(inv.amountPaid);
  const pay = input.amount === undefined ? outstanding : Math.round(input.amount * 100);
  if (pay <= 0) throw badRequest("Nothing is outstanding on this invoice.");
  if (pay > outstanding) throw badRequest("The payment is more than the amount outstanding.");
  const updated = await db.transaction(async (tx) => {
    let incomeId = inv.incomeTransactionId;
    if (input.recordIncome) {
      const vatShare = toPence(inv.total) === 0 ? 0 : Math.round((toPence(inv.vatAmount) * pay) / toPence(inv.total));
      const [txn] = await tx
        .insert(transactionsTable)
        .values({
          businessId: business.id,
          kind: "income",
          date: input.paidAt,
          description: `Payment for invoice ${inv.invoiceNumber}${inv.customerName ? ` (${inv.customerName})` : ""}`,
          category: "Sales",
          amount: penceToDb(pay),
          vatAmount: vatShare ? penceToDb(vatShare) : null,
          netAmount: vatShare ? penceToDb(pay - vatShare) : null,
          allowable: false,
          paymentMethod: input.paymentMethod ?? "bank_transfer",
          contactId: inv.clientId,
          invoiceId: inv.id,
          taxYear: taxYearForDate(input.paidAt),
          source: "Invoice payment",
          createdBy: profile.id,
        })
        .returning();
      incomeId = txn.id;
    }
    const paid = toPence(inv.amountPaid) + pay;
    const [row] = await tx
      .update(invoicesTable)
      .set({
        amountPaid: penceToDb(paid),
        status: paid >= toPence(inv.total) ? "paid" : inv.status === "draft" ? "sent" : inv.status,
        paidAt: paid >= toPence(inv.total) ? input.paidAt : inv.paidAt,
        incomeTransactionId: incomeId,
        updatedAt: new Date(),
      })
      .where(and(eq(invoicesTable.id, inv.id), eq(invoicesTable.businessId, business.id)))
      .returning();
    return row;
  });
  await audit(req, "invoice.payment", "invoice", inv.id, { amountPence: pay, recordIncome: input.recordIncome });
  res.json(invoiceDto(updated));
});

router.post("/invoices/:id/void", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const inv = await loadInvoice(business.id, paramId(req));
  if (toPence(inv.amountPaid) > 0) throw new HttpError(409, "bad_state", "Invoices with payments recorded cannot be voided.");
  const [updated] = await db
    .update(invoicesTable)
    .set({ status: "void", updatedAt: new Date() })
    .where(and(eq(invoicesTable.id, inv.id), eq(invoicesTable.businessId, business.id)))
    .returning();
  await audit(req, "invoice.void", "invoice", inv.id, { invoiceNumber: inv.invoiceNumber });
  res.json(invoiceDto(updated));
});

router.get("/invoices/:id/pdf", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const inv = await loadInvoice(business.id, paramId(req));
  const pdf = await invoicePdf(business, inv);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${invoicePdfFilename(inv)}"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(pdf);
});

export default router;
