import { Router, type IRouter } from "express";
import { and, desc, eq, gte, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { PlatformEarningInput, RecurringInput } from "@workspace/contracts";
import { db, documentsTable, platformEarningsTable, recurringRulesTable, transactionsTable } from "@workspace/db";
import { audit } from "../lib/audit";
import { platformDto, transactionDto } from "../lib/dto";
import { HttpError, badRequest, notFound, paramId, parse } from "../lib/http";
import { poundsToDb, toPence } from "../lib/money";
import { assertLinksBelong } from "../lib/ownership";
import { addDays, addMonths, taxYearForDate, todayISO } from "../lib/periods";
import { ctxOf, requireBusiness } from "../middlewares/auth";
import { createTransaction } from "../services/transactions";

const router: IRouter = Router();

// --- Delivery / courier platform earnings ------------------------------------

router.get("/platform-earnings", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const rows = await db
    .select()
    .from(platformEarningsTable)
    .where(and(eq(platformEarningsTable.businessId, business.id), isNull(platformEarningsTable.deletedAt)))
    .orderBy(desc(platformEarningsTable.periodEnd));
  res.json(rows.map(platformDto));
});

router.post("/platform-earnings", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const input = parse(PlatformEarningInput, req.body);
  if (input.clientRef) {
    const [existing] = await db
      .select()
      .from(platformEarningsTable)
      .where(and(eq(platformEarningsTable.businessId, business.id), eq(platformEarningsTable.clientRef, input.clientRef)));
    if (existing) {
      res.status(200).json(platformDto(existing));
      return;
    }
  }
  await assertLinksBelong(business.id, { documentId: input.documentId });
  // Same platform, same period: almost certainly the same statement twice.
  const [dupe] = await db
    .select({ id: platformEarningsTable.id })
    .from(platformEarningsTable)
    .where(
      and(
        eq(platformEarningsTable.businessId, business.id),
        eq(platformEarningsTable.platform, input.platform),
        eq(platformEarningsTable.periodStart, input.periodStart),
        eq(platformEarningsTable.periodEnd, input.periodEnd),
        isNull(platformEarningsTable.deletedAt),
      ),
    );
  if (dupe && req.query.confirmDuplicate !== "true") {
    throw new HttpError(409, "possible_duplicate", "A statement for this platform and period already exists.", { matches: [dupe] });
  }
  const [row] = await db
    .insert(platformEarningsTable)
    .values({
      businessId: business.id,
      platform: input.platform,
      platformName: input.platformName ?? null,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      grossEarnings: poundsToDb(input.grossEarnings),
      tips: poundsToDb(input.tips),
      bonuses: poundsToDb(input.bonuses),
      fees: poundsToDb(input.fees),
      adjustments: poundsToDb(input.adjustments),
      refundsDeductions: poundsToDb(input.refundsDeductions),
      payout: poundsToDb(input.payout),
      payoutDate: input.payoutDate ?? null,
      taxYear: taxYearForDate(input.periodEnd),
      documentId: input.documentId ?? null,
      notes: input.notes ?? null,
      clientRef: input.clientRef ?? null,
    })
    .returning();
  if (row.documentId) {
    // The uploaded statement has now been reviewed and turned into a record.
    await db
      .update(documentsTable)
      .set({ status: "confirmed" })
      .where(and(eq(documentsTable.id, row.documentId), eq(documentsTable.businessId, business.id)));
  }
  await audit(req, "platform_earning.create", "platform_earning", row.id, { gross: row.grossEarnings, payout: row.payout });
  res.status(201).json(platformDto(row));
});

async function loadEarning(businessId: string, id: string) {
  const [row] = await db
    .select()
    .from(platformEarningsTable)
    .where(and(eq(platformEarningsTable.id, id), eq(platformEarningsTable.businessId, businessId), isNull(platformEarningsTable.deletedAt)));
  if (!row) throw notFound("Platform statement");
  return row;
}

/** Bank deposits that could be this payout: same amount, within 10 days. */
router.get("/platform-earnings/:id/matches", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const earning = await loadEarning(business.id, paramId(req));
  const anchor = earning.payoutDate ?? earning.periodEnd;
  const rows = await db
    .select()
    .from(transactionsTable)
    .where(
      and(
        eq(transactionsTable.businessId, business.id),
        eq(transactionsTable.kind, "income"),
        eq(transactionsTable.amount, earning.payout),
        gte(transactionsTable.date, addDays(anchor, -10)),
        lte(transactionsTable.date, addDays(anchor, 10)),
        isNull(transactionsTable.deletedAt),
        isNull(transactionsTable.platformEarningId),
      ),
    );
  res.json(rows.map(transactionDto));
});

/**
 * Match a bank deposit to a platform payout. The deposit is then excluded from
 * income totals, because the statement already records the gross earnings.
 */
router.post("/platform-earnings/:id/reconcile", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const { transactionId, force } = parse(z.object({ transactionId: z.string().uuid(), force: z.boolean().optional() }), req.body);
  const earning = await loadEarning(business.id, paramId(req));
  if (earning.reconciledTransactionId) throw new HttpError(409, "already_matched", "This statement is already matched to a deposit.");
  const [txn] = await db
    .select()
    .from(transactionsTable)
    .where(and(eq(transactionsTable.id, transactionId), eq(transactionsTable.businessId, business.id), isNull(transactionsTable.deletedAt)));
  if (!txn) throw notFound("Transaction");
  if (txn.kind !== "income") throw badRequest("Only incoming payments can be matched to a payout.");
  if (txn.platformEarningId) throw new HttpError(409, "already_matched", "That deposit is already matched to another statement.");
  if (toPence(txn.amount) !== toPence(earning.payout) && !force) {
    throw new HttpError(409, "amount_mismatch", "The deposit amount does not equal the payout on the statement.", {
      deposit: txn.amount,
      payout: earning.payout,
    });
  }
  await db.transaction(async (tx) => {
    await tx
      .update(transactionsTable)
      .set({ excludedFromTotals: true, exclusionReason: "platform_payout", platformEarningId: earning.id, updatedAt: new Date() })
      .where(eq(transactionsTable.id, txn.id));
    await tx.update(platformEarningsTable).set({ reconciledTransactionId: txn.id }).where(eq(platformEarningsTable.id, earning.id));
  });
  await audit(req, "platform_earning.reconcile", "platform_earning", earning.id, { transactionId: txn.id, forced: Boolean(force) });
  res.json(platformDto({ ...earning, reconciledTransactionId: txn.id }));
});

router.post("/platform-earnings/:id/unreconcile", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const earning = await loadEarning(business.id, paramId(req));
  if (!earning.reconciledTransactionId) throw badRequest("This statement is not matched.");
  await db.transaction(async (tx) => {
    await tx
      .update(transactionsTable)
      .set({ excludedFromTotals: false, exclusionReason: null, platformEarningId: null, updatedAt: new Date() })
      .where(and(eq(transactionsTable.id, earning.reconciledTransactionId!), eq(transactionsTable.businessId, business.id)));
    await tx.update(platformEarningsTable).set({ reconciledTransactionId: null }).where(eq(platformEarningsTable.id, earning.id));
  });
  await audit(req, "platform_earning.unreconcile", "platform_earning", earning.id, { transactionId: earning.reconciledTransactionId });
  res.json(platformDto({ ...earning, reconciledTransactionId: null }));
});

router.delete("/platform-earnings/:id", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const earning = await loadEarning(business.id, paramId(req));
  if (earning.reconciledTransactionId) throw badRequest("Unmatch the bank deposit before deleting this statement.");
  await db.update(platformEarningsTable).set({ deletedAt: new Date() }).where(eq(platformEarningsTable.id, earning.id));
  await audit(req, "platform_earning.delete", "platform_earning", earning.id);
  res.status(204).end();
});

// --- Recurring income and expenses -------------------------------------------

function nextOccurrence(date: string, frequency: string): string {
  switch (frequency) {
    case "weekly":
      return addDays(date, 7);
    case "monthly":
      return addMonths(date, 1);
    case "quarterly":
      return addMonths(date, 3);
    default:
      return addMonths(date, 12);
  }
}

router.get("/recurring", requireBusiness("read"), async (req, res) => {
  const { business } = ctxOf(req);
  const rows = await db.select().from(recurringRulesTable).where(eq(recurringRulesTable.businessId, business.id));
  res.json(rows.map((r) => ({ ...r, amount: Number(r.amount) })));
});

router.post("/recurring", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const input = parse(RecurringInput, req.body);
  await assertLinksBelong(business.id, { contactId: input.contactId });
  const [row] = await db
    .insert(recurringRulesTable)
    .values({
      ...input,
      amount: poundsToDb(input.amount),
      endDate: input.endDate ?? null,
      contactId: input.contactId ?? null,
      businessId: business.id,
      nextDate: input.startDate,
    })
    .returning();
  await audit(req, "recurring.create", "recurring_rule", row.id);
  res.status(201).json({ ...row, amount: Number(row.amount) });
});

router.patch("/recurring/:id", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const { active } = parse(z.object({ active: z.boolean() }), req.body);
  const [row] = await db
    .update(recurringRulesTable)
    .set({ active })
    .where(and(eq(recurringRulesTable.id, paramId(req)), eq(recurringRulesTable.businessId, business.id)))
    .returning();
  if (!row) throw notFound("Recurring item");
  await audit(req, "recurring.update", "recurring_rule", row.id, { active });
  res.json({ ...row, amount: Number(row.amount) });
});

/**
 * Creates the records that are due up to today. Only runs when the user asks;
 * idempotent (clientRef per rule and date), so running twice is harmless.
 */
router.post("/recurring/run", requireBusiness("write"), async (req, res) => {
  const { business } = ctxOf(req);
  const today = todayISO();
  const rules = await db
    .select()
    .from(recurringRulesTable)
    .where(and(eq(recurringRulesTable.businessId, business.id), eq(recurringRulesTable.active, true), lte(recurringRulesTable.nextDate, today)));
  const created = [];
  for (const rule of rules) {
    let next = rule.nextDate;
    let guard = 0;
    while (next <= today && (!rule.endDate || next <= rule.endDate) && guard++ < 120) {
      const { transaction, created: isNew } = await createTransaction(
        req,
        {
          kind: rule.kind as "income" | "expense",
          date: next,
          description: rule.description,
          category: rule.category,
          amount: Number(rule.amount),
          allowable: rule.allowable,
          contactId: rule.contactId,
          clientRef: `recurring:${rule.id}:${next}`,
        },
        { recurringRuleId: rule.id, skipDuplicateCheck: true, auditAction: "transaction.create_recurring" },
      );
      if (isNew) created.push(transactionDto(transaction));
      next = nextOccurrence(next, rule.frequency);
    }
    await db
      .update(recurringRulesTable)
      .set({ nextDate: next, active: !rule.endDate || next <= rule.endDate })
      .where(eq(recurringRulesTable.id, rule.id));
  }
  res.json({ created });
});

export default router;
