import { Router, type IRouter } from "express";
import { and, desc, eq, gte, ilike, isNull, lte, or, type SQL } from "drizzle-orm";
import { TransactionInput, TransactionUpdate } from "@workspace/contracts";
import { db, transactionsTable } from "@workspace/db";
import { audit } from "../lib/audit";
import { transactionDto } from "../lib/dto";
import { badRequest, notFound, paramId, parse, queryDate, queryString } from "../lib/http";
import { penceToDb } from "../lib/money";
import { assertLinksBelong } from "../lib/ownership";
import { isTaxYear, taxYearForDate, taxYearRange } from "../lib/periods";
import { ctxOf, requireBusiness } from "../middlewares/auth";
import { createTransaction } from "../services/transactions";

const router: IRouter = Router();

router.get("/transactions", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const filters: SQL[] = [eq(transactionsTable.businessId, business.id), isNull(transactionsTable.deletedAt)];
  const taxYear = queryString(req, "taxYear");
  if (taxYear) {
    if (!isTaxYear(taxYear)) throw badRequest("taxYear must look like 2025-26");
    const r = taxYearRange(taxYear);
    filters.push(gte(transactionsTable.date, r.from), lte(transactionsTable.date, r.to));
  }
  const from = queryDate(req, "from");
  const to = queryDate(req, "to");
  if (from) filters.push(gte(transactionsTable.date, from));
  if (to) filters.push(lte(transactionsTable.date, to));
  const kind = queryString(req, "kind");
  if (kind === "income" || kind === "expense") filters.push(eq(transactionsTable.kind, kind));
  const category = queryString(req, "category");
  if (category) filters.push(eq(transactionsTable.category, category));
  const vehicleId = queryString(req, "vehicleId");
  if (vehicleId) filters.push(eq(transactionsTable.vehicleId, vehicleId));
  const q = queryString(req, "q");
  if (q) {
    const pattern = `%${q.replace(/[%_\\]/g, "\\$&").slice(0, 100)}%`;
    filters.push(or(ilike(transactionsTable.description, pattern), ilike(transactionsTable.category, pattern))!);
  }
  const limit = Math.min(Number(queryString(req, "limit") ?? 500) || 500, 2000);
  const offset = Math.max(Number(queryString(req, "offset") ?? 0) || 0, 0);
  const rows = await db
    .select()
    .from(transactionsTable)
    .where(and(...filters))
    .orderBy(desc(transactionsTable.date), desc(transactionsTable.createdAt))
    .limit(limit)
    .offset(offset);
  res.json(rows.map(transactionDto));
});

router.post("/transactions", requireBusiness("write"), async (req, res) => {
  const input = parse(TransactionInput, req.body);
  const { transaction, created } = await createTransaction(req, input);
  res.status(created ? 201 : 200).json(transactionDto(transaction));
});

async function loadOwned(businessId: string, id: string) {
  const [row] = await db
    .select()
    .from(transactionsTable)
    .where(and(eq(transactionsTable.id, id), eq(transactionsTable.businessId, businessId), isNull(transactionsTable.deletedAt)))
    .limit(1);
  if (!row) throw notFound("Transaction");
  return row;
}

router.get("/transactions/:id", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  res.json(transactionDto(await loadOwned(business.id, paramId(req))));
});

router.patch("/transactions/:id", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const existing = await loadOwned(business.id, paramId(req));
  const input = parse(TransactionUpdate, req.body);
  await assertLinksBelong(business.id, input);
  const amountPence = input.amount !== undefined ? Math.round(input.amount * 100) : Math.round(Number(existing.amount) * 100);
  const vatPence =
    input.vatAmount !== undefined
      ? input.vatAmount === null
        ? null
        : Math.round(input.vatAmount * 100)
      : existing.vatAmount === null
        ? null
        : Math.round(Number(existing.vatAmount) * 100);
  if (vatPence !== null && vatPence > amountPence) throw badRequest("VAT cannot exceed the gross amount");
  const date = input.date ?? existing.date;
  const kind = input.kind ?? existing.kind;
  const [updated] = await db
    .update(transactionsTable)
    .set({
      kind,
      date,
      taxYear: taxYearForDate(date),
      description: input.description ?? existing.description,
      category: input.category ?? existing.category,
      amount: penceToDb(amountPence),
      vatAmount: vatPence === null ? null : penceToDb(vatPence),
      netAmount: vatPence === null ? null : penceToDb(amountPence - vatPence),
      vatRate: input.vatRate !== undefined ? (input.vatRate === null ? null : String(input.vatRate)) : existing.vatRate,
      allowable: kind === "income" ? false : (input.allowable ?? existing.allowable),
      businessUsePercent: input.businessUsePercent ?? existing.businessUsePercent,
      paymentMethod: input.paymentMethod !== undefined ? input.paymentMethod : existing.paymentMethod,
      source: input.source !== undefined ? input.source : existing.source,
      notes: input.notes !== undefined ? input.notes : existing.notes,
      contactId: input.contactId !== undefined ? input.contactId : existing.contactId,
      vehicleId: input.vehicleId !== undefined ? input.vehicleId : existing.vehicleId,
      updatedAt: new Date(),
    })
    .where(and(eq(transactionsTable.id, existing.id), eq(transactionsTable.businessId, business.id)))
    .returning();
  await audit(req, "transaction.update", "transaction", existing.id, {
    before: { amount: existing.amount, date: existing.date, category: existing.category, kind: existing.kind },
    after: { amount: updated.amount, date: updated.date, category: updated.category, kind: updated.kind },
  });
  res.json(transactionDto(updated));
});

// Soft delete: the record is hidden from all totals but kept for the audit trail.
router.delete("/transactions/:id", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const existing = await loadOwned(business.id, paramId(req));
  if (existing.platformEarningId) {
    throw badRequest("This deposit is matched to a platform statement. Unmatch it first.");
  }
  await db
    .update(transactionsTable)
    .set({ deletedAt: new Date() })
    .where(and(eq(transactionsTable.id, existing.id), eq(transactionsTable.businessId, business.id)));
  await audit(req, "transaction.delete", "transaction", existing.id, { amount: existing.amount, date: existing.date });
  res.status(204).end();
});

export default router;
