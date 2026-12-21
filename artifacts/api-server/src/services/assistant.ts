/**
 * The rule-based assistant bound to the API server's own database. The
 * question handling is in assistant-core.ts, shared with the Supabase
 * "reports" Edge Function.
 */
import type { Business } from "@workspace/db";
import { todayISO } from "../lib/periods";
import * as core from "./assistant-core";
import { dbLedgerSource } from "./ledger";

export { resolvePeriod } from "./assistant-core";

export const answerQuestion = (business: Business, question: string, today = todayISO()) =>
  core.answerQuestion(dbLedgerSource, business, question, today);
