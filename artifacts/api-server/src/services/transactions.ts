import { and, eq } from "drizzle-orm";
import type { Request } from "express";
import type { DuplicateWarning, TransactionInput } from "@workspace/contracts";
import { db, transactionsTable, type Transaction } from "@workspace/db";
import { audit } from "../lib/audit";
import { defaultAllowable } from "../lib/categories";
import { HttpError } from "../lib/http";
import { penceToDb, penceToPounds } from "../lib/money";
import { assertLinksBelong } from "../lib/ownership";
import { taxYearForDate } from "../lib/periods";
import { ctxOf } from "../middlewares/auth";
import { findDuplicateTransactions } from "./ledger";

type Executor = Pick<typeof db, "select" | "insert" | "update">;

export interface CreateTransactionOptions {
  importRowId?: string | null;
  recurringRuleId?: string | null;
  invoiceId?: string | null;
  skipDuplicateCheck?: boolean;
  executor?: Executor;
  auditAction?: string;
}

/**
 * Creates a confirmed transaction for the active business.
 *  - Idempotent: a repeated clientRef returns the original record (status 200).
 *  - Warns about likely duplicates (409) unless confirmDuplicate is set.
 */
export async function createTransaction(
  req: Request,
  input: TransactionInput,
  options: CreateTransactionOptions = {},
): Promise<{ transaction: Transaction; created: boolean }> {
  const { business, profile } = ctxOf(req);
  const executor = options.executor ?? db;
  if (input.clientRef) {
    const [existing] = await executor
      .select()
      .from(transactionsTable)
      .where(and(eq(transactionsTable.businessId, business.id), eq(transactionsTable.clientRef, input.clientRef)))
      .limit(1);
    if (existing) return { transaction: existing, created: false };
  }
  await assertLinksBelong(business.id, input);
  const amountPence = Math.round(input.amount * 100);
  if (!options.skipDuplicateCheck && !input.confirmDuplicate) {
    const matches = await findDuplicateTransactions(business.id, input.kind, input.date, amountPence);
    if (matches.length) {
      const warning: DuplicateWarning = {
        error: "possible_duplicate",
        message: "A record with the same amount and a similar date already exists. Save anyway if this is a separate transaction.",
        matches: matches.map((m) => ({
          id: m.id,
          date: m.date,
          description: m.description,
          amount: penceToPounds(Math.round(Number(m.amount) * 100)),
          kind: m.kind as "income" | "expense",
        })),
      };
      throw new HttpError(409, "possible_duplicate", warning.message, warning);
    }
  }
  const vatPence = input.vatAmount == null ? null : Math.round(input.vatAmount * 100);
  const allowable = input.kind === "income" ? false : (input.allowable ?? defaultAllowable(input.category));
  const values = {
    businessId: business.id,
    kind: input.kind,
    date: input.date,
    description: input.description,
    category: input.category,
    amount: penceToDb(amountPence),
    vatAmount: vatPence === null ? null : penceToDb(vatPence),
    netAmount: vatPence === null ? null : penceToDb(amountPence - vatPence),
    vatRate: input.vatRate == null ? null : String(input.vatRate),
    allowable,
    businessUsePercent: input.businessUsePercent ?? 100,
    paymentMethod: input.paymentMethod ?? null,
    source: input.source ?? null,
    notes: input.notes ?? null,
    contactId: input.contactId ?? null,
    vehicleId: input.vehicleId ?? null,
    documentId: input.documentId ?? null,
    invoiceId: options.invoiceId ?? null,
    importRowId: options.importRowId ?? null,
    recurringRuleId: options.recurringRuleId ?? null,
    taxYear: taxYearForDate(input.date),
    clientRef: input.clientRef ?? null,
    createdBy: profile.id,
  };
  const inserted = await executor
    .insert(transactionsTable)
    .values(values)
    .onConflictDoNothing({ target: [transactionsTable.businessId, transactionsTable.clientRef] })
    .returning();
  if (!inserted.length && input.clientRef) {
    // Lost a race with an identical retry; return the winner.
    const [existing] = await executor
      .select()
      .from(transactionsTable)
      .where(and(eq(transactionsTable.businessId, business.id), eq(transactionsTable.clientRef, input.clientRef)))
      .limit(1);
    return { transaction: existing, created: false };
  }
  const transaction = inserted[0];
  await audit(req, options.auditAction ?? "transaction.create", "transaction", transaction.id, {
    kind: transaction.kind,
    amount: transaction.amount,
    date: transaction.date,
    importRowId: options.importRowId ?? undefined,
  }, executor);
  return { transaction, created: true };
}
