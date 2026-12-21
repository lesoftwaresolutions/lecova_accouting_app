/**
 * The accounting engine bound to the API server's own database. The
 * calculations themselves are in ledger-core.ts, shared with the Supabase
 * "reports" Edge Function, so both produce the same figures.
 */
import { and, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import {
  db,
  documentsTable,
  importRowsTable,
  invoicesTable,
  mileageLogsTable,
  platformEarningsTable,
  transactionsTable,
  vehiclesTable,
} from "@workspace/db";
import type { Business } from "@workspace/db";
import * as core from "./ledger-core";
import type { Ledger, LedgerSource } from "./ledger-core";
import { addDays, todayISO } from "../lib/periods";

export type { Ledger, LedgerSource } from "./ledger-core";
export { mileageSummaryFromLedger, profitAndLossFromLedger } from "./ledger-core";

export async function loadLedger(businessId: string, from: string, to: string): Promise<Ledger> {
  const [transactions, platform, journeys, vehicles] = await Promise.all([
    db
      .select()
      .from(transactionsTable)
      .where(
        and(
          eq(transactionsTable.businessId, businessId),
          gte(transactionsTable.date, from),
          lte(transactionsTable.date, to),
          isNull(transactionsTable.deletedAt),
        ),
      )
      .orderBy(desc(transactionsTable.date)),
    db
      .select()
      .from(platformEarningsTable)
      .where(
        and(
          eq(platformEarningsTable.businessId, businessId),
          gte(platformEarningsTable.periodEnd, from),
          lte(platformEarningsTable.periodEnd, to),
          isNull(platformEarningsTable.deletedAt),
        ),
      ),
    db
      .select()
      .from(mileageLogsTable)
      .where(
        and(
          eq(mileageLogsTable.businessId, businessId),
          gte(mileageLogsTable.date, from),
          lte(mileageLogsTable.date, to),
          isNull(mileageLogsTable.deletedAt),
        ),
      ),
    db.select().from(vehiclesTable).where(eq(vehiclesTable.businessId, businessId)),
  ]);
  return { transactions, platform, journeys, vehicles };
}

export const dbLedgerSource: LedgerSource = {
  loadLedger,
  openInvoices: (businessId) =>
    db.select().from(invoicesTable).where(and(eq(invoicesTable.businessId, businessId), eq(invoicesTable.status, "sent"))),
  recentTransactions: (businessId, limit) =>
    db
      .select()
      .from(transactionsTable)
      .where(and(eq(transactionsTable.businessId, businessId), isNull(transactionsTable.deletedAt)))
      .orderBy(desc(transactionsTable.date), desc(transactionsTable.createdAt), desc(transactionsTable.id)) // id: stable order for same-moment rows
      .limit(limit),
  async pendingReview(businessId) {
    const [{ docs }] = await db
      .select({ docs: sql<number>`count(*)::int` })
      .from(documentsTable)
      .where(and(eq(documentsTable.businessId, businessId), eq(documentsTable.status, "needs_review"), isNull(documentsTable.deletedAt)));
    const [{ rows }] = await db
      .select({ rows: sql<number>`count(*)::int` })
      .from(importRowsTable)
      .where(and(eq(importRowsTable.businessId, businessId), eq(importRowsTable.decision, "pending")));
    return { documents: docs, importRows: rows };
  },
};

export const profitAndLoss = (business: Business, from: string, to: string) => core.profitAndLoss(dbLedgerSource, business, from, to);
export const mileageSummary = (business: Business, taxYear: string) => core.mileageSummary(dbLedgerSource, business, taxYear);
export const cashFlow = (business: Business, from: string, to: string) => core.cashFlow(dbLedgerSource, business, from, to);
export const taxSummary = (business: Business, taxYear: string) => core.taxSummary(dbLedgerSource, business, taxYear);
export const dashboard = (business: Business, today = todayISO()) => core.dashboard(dbLedgerSource, business, today);

/** Likely duplicates: same kind, same amount, within ±3 days, not deleted. */
export async function findDuplicateTransactions(
  businessId: string,
  kind: string,
  date: string,
  amountPence: number,
  excludeId?: string,
) {
  const rows = await db
    .select()
    .from(transactionsTable)
    .where(
      and(
        eq(transactionsTable.businessId, businessId),
        eq(transactionsTable.kind, kind),
        eq(transactionsTable.amount, (amountPence / 100).toFixed(2)),
        gte(transactionsTable.date, addDays(date, -3)),
        lte(transactionsTable.date, addDays(date, 3)),
        isNull(transactionsTable.deletedAt),
      ),
    )
    .limit(5);
  return rows.filter((r) => r.id !== excludeId);
}

