/**
 * Firestore -> PostgreSQL migration for LECOVA mobile beta data.
 *
 * Three separate steps, so nothing is written until a person has read the plan:
 *
 *   export  Read-only. Downloads users/{uid}, users/{uid}/transactions and
 *           users/{uid}/mileage from Firestore (REST API, GET requests only)
 *           into a local JSON snapshot. Needs FIREBASE_PROJECT_ID and an OAuth
 *           access token in FIRESTORE_ACCESS_TOKEN (for example from
 *           `gcloud auth print-access-token` for an account with read access).
 *   plan    Dry run. Reads the snapshot and the PostgreSQL database (SELECT
 *           only) and writes a plan: who maps to which profile/business, which
 *           records would be imported, skipped or need a decision. No writes.
 *   apply   Writes the plan. Refuses to run unless LECOVA_MIGRATION_APPROVED=yes
 *           and --i-have-a-backup are both given. One database transaction per
 *           user, idempotent (client_ref = "fs:<firestore id>"), and writes a
 *           rollback SQL file listing every row it created.
 *
 * Firestore is never modified by this script. The snapshot contains private
 * financial data: keep it out of git (.data/ is ignored) and delete it after use.
 *
 * Usage (from the repo root):
 *   pnpm --filter @workspace/scripts migrate:firestore export --out .data/migration/snapshot.json
 *   pnpm --filter @workspace/scripts migrate:firestore plan   --snapshot .data/migration/snapshot.json
 *   pnpm --filter @workspace/scripts migrate:firestore apply  --snapshot .data/migration/snapshot.json --i-have-a-backup
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import pg from "pg";

// ---------------------------------------------------------------- types

export interface FsTransaction {
  id: string;
  date?: unknown;
  kind?: unknown;
  description?: unknown;
  category?: unknown;
  amountPence?: unknown;
  allowable?: unknown;
  source?: unknown;
  taxYear?: unknown;
}
export interface FsMileage {
  id: string;
  date?: unknown;
  purpose?: unknown;
  miles?: unknown;
  amountPence?: unknown;
  taxYear?: unknown;
}
export interface FsUser {
  uid: string;
  profile: { email?: unknown; businessName?: unknown } | null;
  transactions: FsTransaction[];
  mileage: FsMileage[];
}
export interface Snapshot {
  format: "lecova-firestore-snapshot/1";
  projectId: string;
  exportedAt: string;
  users: FsUser[];
}

type Decision = "import" | "skip_already_migrated" | "skip_invalid" | "needs_review_possible_duplicate";

export interface PlannedTransaction {
  firestoreId: string;
  clientRef: string;
  decision: Decision;
  reasons: string[];
  row?: { kind: "income" | "expense"; date: string; description: string; category: string; amount: string; allowable: boolean; source: string | null; taxYear: string };
}
export interface PlannedJourney {
  firestoreId: string;
  clientRef: string;
  decision: Exclude<Decision, "needs_review_possible_duplicate">;
  reasons: string[];
  row?: { date: string; purpose: string; miles: string; amountClaimed: string; taxYear: string };
}
export interface UserPlan {
  uid: string;
  email: string | null;
  businessName: string;
  status: "ready" | "blocked";
  blockers: string[];
  warnings: string[];
  profile: { action: "create" | "reuse"; id?: string };
  business: { action: "create" | "reuse"; id?: string; name: string };
  transactions: PlannedTransaction[];
  journeys: PlannedJourney[];
}
export interface MigrationPlan {
  format: "lecova-migration-plan/1";
  createdAt: string;
  snapshotSha256: string;
  database: string;
  options: { includeUninvited: boolean; importPossibleDuplicates: boolean };
  totals: Record<string, number>;
  users: UserPlan[];
}

// ---------------------------------------------------------------- helpers

const ISO = /^\d{4}-\d{2}-\d{2}$/;
export function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !ISO.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}
/** UK tax year label (e.g. "2025-26") for an ISO date; the year starts on 6 April. */
export function taxYearFor(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const start = m > 4 || (m === 4 && d >= 6) ? y : y - 1;
  return `${start}-${String(start + 1).slice(-2)}`;
}
export const penceToPounds = (p: number) => (p / 100).toFixed(2);
export const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
export const normEmail = (v: unknown) => (typeof v === "string" && v.includes("@") ? v.trim().toLowerCase() : null);
const dupKey = (date: string, amount: string, description: string) => `${date}|${amount}|${description.trim().toLowerCase()}`;

export function args(argv: string[]) {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (!a.startsWith("--")) continue;
    const next = argv[i + 1];
    if (next && !next.startsWith("--")) { out[a.slice(2)] = next; i++; } else out[a.slice(2)] = true;
  }
  return out;
}
export function dbLabel(url: string) {
  try { const u = new URL(url); return `${u.hostname}${u.port ? `:${u.port}` : ""}${u.pathname}`; } catch { return "(unparseable DATABASE_URL)"; }
}
export function writeJson(path: string, data: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data, null, 2), { mode: 0o600 });
}

// ---------------------------------------------------------------- export (read-only)

type FsValue = Record<string, unknown>;
/** Decodes Firestore REST typed values into plain JSON. */
export function decodeValue(v: FsValue): unknown {
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("timestampValue" in v) return v.timestampValue;
  if ("mapValue" in v) return decodeFields(((v.mapValue as { fields?: Record<string, FsValue> }).fields) ?? {});
  if ("arrayValue" in v) return (((v.arrayValue as { values?: FsValue[] }).values) ?? []).map(decodeValue);
  return undefined;
}
function decodeFields(fields: Record<string, FsValue>) {
  return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, decodeValue(v)]));
}

async function listDocuments(base: string, token: string, path: string) {
  const docs: { id: string; data: Record<string, unknown> }[] = [];
  let pageToken = "";
  do {
    const url = `${base}/${path}?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Firestore GET ${path} failed: ${res.status} ${await res.text()}`);
    const body = (await res.json()) as { documents?: { name: string; fields?: Record<string, FsValue> }[]; nextPageToken?: string };
    for (const d of body.documents ?? []) docs.push({ id: d.name.split("/").pop()!, data: decodeFields(d.fields ?? {}) });
    pageToken = body.nextPageToken ?? "";
  } while (pageToken);
  return docs;
}

export async function runExport(opts: Record<string, string | boolean>) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const token = process.env.FIRESTORE_ACCESS_TOKEN;
  if (!projectId || !token) throw new Error("Set FIREBASE_PROJECT_ID and FIRESTORE_ACCESS_TOKEN (read-only access is enough).");
  const out = resolve(String(opts.out ?? ".data/migration/snapshot.json"));
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
  // Profiles are listed from the users collection. A user who has records but no
  // profile document would be missed here; the plan step reports profile-less users
  // it does see, and the count is printed so it can be compared with Firebase Auth.
  const userDocs = await listDocuments(base, token, "users");
  const users: FsUser[] = [];
  for (const u of userDocs) {
    const [transactions, mileage] = await Promise.all([
      listDocuments(base, token, `users/${u.id}/transactions`),
      listDocuments(base, token, `users/${u.id}/mileage`),
    ]);
    users.push({
      uid: u.id,
      profile: u.data,
      transactions: transactions.map((t) => ({ id: t.id, ...t.data })),
      mileage: mileage.map((m) => ({ id: m.id, ...m.data })),
    });
  }
  const snapshot: Snapshot = { format: "lecova-firestore-snapshot/1", projectId, exportedAt: new Date().toISOString(), users };
  writeJson(out, snapshot);
  console.log(`Exported ${users.length} user(s), ${users.reduce((n, u) => n + u.transactions.length, 0)} transaction(s), ${users.reduce((n, u) => n + u.mileage.length, 0)} journey(s) to ${out}`);
  console.log("This file contains private financial data. Keep it out of git and delete it after the migration.");
}

/** What already exists in the target business, so a re-run skips copied records and flags duplicates. */
export interface ExistingRecords {
  transactionRefs: Set<string>;
  transactionKeys: Set<string>;
  journeyRefs: Set<string>;
}
export const noExistingRecords = (): ExistingRecords => ({ transactionRefs: new Set(), transactionKeys: new Set(), journeyRefs: new Set() });
export const duplicateKey = (date: string, amount: string, description: string) => dupKey(date, amount, description);

/**
 * Checks and converts one Firestore user's records. Shared by the PostgreSQL and
 * Supabase targets, so both apply exactly the same rules. No I/O.
 */
export function planRecords(
  u: FsUser,
  existing: ExistingRecords,
  importPossibleDuplicates: boolean,
  refPrefix = "fs:",
  maxRefLength = Infinity,
): { transactions: PlannedTransaction[]; journeys: PlannedJourney[] } {
  const existingRefs = existing.transactionRefs;
  const existingKeys = existing.transactionKeys;
  const existingJourneyRefs = existing.journeyRefs;
  const options = { importPossibleDuplicates };
  const batchKeys = new Set<string>();
  const transactions: PlannedTransaction[] = u.transactions.map((t) => {
    const clientRef = `${refPrefix}${t.id}`;
    if (clientRef.length > maxRefLength) return { firestoreId: t.id, clientRef, decision: "skip_invalid", reasons: ["The Firestore id is too long to keep as a reference."] };
    if (existingRefs.has(clientRef)) return { firestoreId: t.id, clientRef, decision: "skip_already_migrated", reasons: ["Already imported by an earlier run."] };
    const reasons: string[] = [];
    if (!isIsoDate(t.date)) reasons.push("Date is not a valid YYYY-MM-DD date.");
    if (t.kind !== "income" && t.kind !== "expense") reasons.push("Kind is neither income nor expense.");
    if (!Number.isInteger(t.amountPence) || (t.amountPence as number) <= 0) reasons.push("Amount is not a positive whole number of pence.");
    const description = str(t.description, 240);
    if (!description) reasons.push("Description is empty.");
    if (reasons.length) return { firestoreId: t.id, clientRef, decision: "skip_invalid", reasons };
    const date = t.date as string;
    const amount = penceToPounds(t.amountPence as number);
    const taxYear = taxYearFor(date);
    if (t.taxYear !== taxYear) reasons.push(`Stored tax year "${String(t.taxYear)}" corrected to ${taxYear} from the date.`);
    const key = dupKey(date, amount, description);
    const row = {
      kind: t.kind as "income" | "expense",
      date,
      description,
      category: str(t.category, 100) || "Other",
      amount,
      allowable: t.kind === "expense" ? t.allowable !== false : false,
      source: str(t.source, 240) || null,
      taxYear,
    };
    if (existingKeys.has(key) || batchKeys.has(key)) {
      reasons.push("Same date, amount and description as another record.");
      batchKeys.add(key);
      return { firestoreId: t.id, clientRef, decision: options.importPossibleDuplicates ? "import" : "needs_review_possible_duplicate", reasons, row };
    }
    batchKeys.add(key);
    return { firestoreId: t.id, clientRef, decision: "import", reasons, row };
  });

  const journeys: PlannedJourney[] = u.mileage.map((m) => {
    const clientRef = `${refPrefix}${m.id}`;
    if (clientRef.length > maxRefLength) return { firestoreId: m.id, clientRef, decision: "skip_invalid", reasons: ["The Firestore id is too long to keep as a reference."] };
    if (existingJourneyRefs.has(clientRef)) return { firestoreId: m.id, clientRef, decision: "skip_already_migrated", reasons: ["Already imported by an earlier run."] };
    const reasons: string[] = [];
    if (!isIsoDate(m.date)) reasons.push("Date is not a valid YYYY-MM-DD date.");
    if (typeof m.miles !== "number" || !(m.miles > 0) || m.miles > 100000) reasons.push("Miles is not a positive number.");
    const purpose = str(m.purpose, 240);
    if (!purpose) reasons.push("Purpose is empty.");
    if (reasons.length) return { firestoreId: m.id, clientRef, decision: "skip_invalid", reasons };
    const date = m.date as string;
    const taxYear = taxYearFor(date);
    if (m.taxYear !== taxYear) reasons.push(`Stored tax year "${String(m.taxYear)}" corrected to ${taxYear} from the date.`);
    const legacy = Number.isInteger(m.amountPence) ? penceToPounds(m.amountPence as number) : "0.00";
    reasons.push("No vehicle is recorded in Firestore; the journey is imported without one and the claim is recalculated by the tax rules, not copied.");
    return { firestoreId: m.id, clientRef, decision: "import", reasons, row: { date, purpose, miles: (m.miles as number).toFixed(2), amountClaimed: legacy, taxYear } };
  });
  return { transactions, journeys };
}

// ---------------------------------------------------------------- plan (read-only)

export async function buildPlan(
  client: pg.ClientBase,
  snapshot: Snapshot,
  snapshotSha256: string,
  database: string,
  options: MigrationPlan["options"],
): Promise<MigrationPlan> {
  if (snapshot.format !== "lecova-firestore-snapshot/1") throw new Error("Unrecognised snapshot format.");
  const users: UserPlan[] = [];
  const seenEmails = new Map<string, string>();

  for (const u of snapshot.users) {
    const email = normEmail(u.profile?.email);
    const businessName = str(u.profile?.businessName, 120) || (email ? `${email.split("@")[0]}'s business` : "My business");
    const blockers: string[] = [];
    const warnings: string[] = [];
    if (!u.profile) warnings.push("No Firestore profile document; the business name is a placeholder.");
    if (!email) blockers.push("No email address in the Firestore profile, so the user cannot be matched to an invite.");
    if (email && seenEmails.has(email)) blockers.push(`Same email as Firebase user ${seenEmails.get(email)}; decide which account is kept.`);
    if (email) seenEmails.set(email, u.uid);

    if (email) {
      const invite = await client.query(`select revoked from beta_invites where lower(email) = $1`, [email]);
      if (!invite.rowCount) {
        (options.includeUninvited ? warnings : blockers).push("Email is not on the beta invite list, so this user could not sign in to the shared backend.");
      } else if (invite.rows[0].revoked) blockers.push("This user's invite has been revoked.");
    }

    // Profile: reuse one the API already created for this Firebase user.
    const prof = await client.query(`select id, email from profiles where firebase_uid = $1`, [u.uid]);
    const profileId: string | undefined = prof.rows[0]?.id;
    if (profileId && email && prof.rows[0].email && String(prof.rows[0].email).toLowerCase() !== email) {
      warnings.push(`Profile email (${prof.rows[0].email}) differs from Firestore (${email}); the sign-in email is kept.`);
    }
    if (!profileId && email) {
      const sameEmail = await client.query(`select id from profiles where lower(email) = $1 and (firebase_uid is distinct from $2)`, [email, u.uid]);
      if (sameEmail.rowCount) blockers.push("Another profile already uses this email with a different Firebase account.");
    }

    // Business: if the user already set one up in the shared backend, records would
    // be merged into it. That is reported, never assumed.
    let business: UserPlan["business"] = { action: "create", name: businessName };
    if (profileId) {
      const owned = await client.query(
        `select b.id, b.name from business_members m join businesses b on b.id = m.business_id where m.profile_id = $1 and m.role = 'owner' order by b.created_at`,
        [profileId],
      );
      if (owned.rowCount && owned.rowCount > 1) blockers.push(`User owns ${owned.rowCount} businesses in the shared backend; choose which one receives the Firestore records.`);
      else if (owned.rowCount === 1) {
        business = { action: "reuse", id: owned.rows[0].id, name: owned.rows[0].name };
        warnings.push(`User already has a shared-backend business ("${owned.rows[0].name}"); Firestore records would be added to it.`);
      }
    }

    // Existing records in that business, for idempotency and duplicate checks.
    const existingRefs = new Set<string>();
    const existingKeys = new Set<string>();
    const existingJourneyRefs = new Set<string>();
    if (business.id) {
      const tx = await client.query(
        `select client_ref, date::text as date, amount::text as amount, description from accounting_transactions where business_id = $1 and deleted_at is null`,
        [business.id],
      );
      for (const r of tx.rows) {
        if (r.client_ref) existingRefs.add(r.client_ref);
        existingKeys.add(dupKey(r.date, Number(r.amount).toFixed(2), r.description));
      }
      const jr = await client.query(`select client_ref from mileage_logs where business_id = $1 and client_ref is not null`, [business.id]);
      for (const r of jr.rows) existingJourneyRefs.add(r.client_ref);
    }

    const { transactions, journeys } = planRecords(u, { transactionRefs: existingRefs, transactionKeys: existingKeys, journeyRefs: existingJourneyRefs }, options.importPossibleDuplicates);

    users.push({
      uid: u.uid,
      email,
      businessName,
      status: blockers.length ? "blocked" : "ready",
      blockers,
      warnings,
      profile: profileId ? { action: "reuse", id: profileId } : { action: "create" },
      business,
      transactions,
      journeys,
    });
  }

  const count = (pred: (u: UserPlan) => number) => users.reduce((n, u) => n + pred(u), 0);
  const totals = {
    users: users.length,
    usersReady: users.filter((u) => u.status === "ready").length,
    usersBlocked: users.filter((u) => u.status === "blocked").length,
    transactionsToImport: count((u) => (u.status === "ready" ? u.transactions.filter((t) => t.decision === "import").length : 0)),
    transactionsNeedingReview: count((u) => u.transactions.filter((t) => t.decision === "needs_review_possible_duplicate").length),
    transactionsInvalid: count((u) => u.transactions.filter((t) => t.decision === "skip_invalid").length),
    transactionsAlreadyMigrated: count((u) => u.transactions.filter((t) => t.decision === "skip_already_migrated").length),
    journeysToImport: count((u) => (u.status === "ready" ? u.journeys.filter((j) => j.decision === "import").length : 0)),
    journeysInvalid: count((u) => u.journeys.filter((j) => j.decision === "skip_invalid").length),
    journeysAlreadyMigrated: count((u) => u.journeys.filter((j) => j.decision === "skip_already_migrated").length),
  };
  return { format: "lecova-migration-plan/1", createdAt: new Date().toISOString(), snapshotSha256, database, options, totals, users };
}

export function planSummary(plan: MigrationPlan): string {
  const lines = [
    `# LECOVA Firestore migration plan (dry run)`,
    ``,
    `Database: ${plan.database}  ·  Snapshot SHA-256: ${plan.snapshotSha256.slice(0, 16)}…  ·  ${plan.createdAt}`,
    ``,
    ...Object.entries(plan.totals).map(([k, v]) => `- ${k}: ${v}`),
    ``,
  ];
  for (const u of plan.users) {
    // The summary carries the uid and email only (needed to act on blockers), never amounts or descriptions.
    lines.push(`## ${u.email ?? "(no email)"} — ${u.status.toUpperCase()}`);
    lines.push(`Firebase uid ${u.uid}; profile: ${u.profile.action}; business: ${u.business.action} "${u.business.name}"`);
    for (const b of u.blockers) lines.push(`- BLOCKER: ${b}`);
    for (const w of u.warnings) lines.push(`- warning: ${w}`);
    const t = u.transactions;
    lines.push(`- transactions: ${t.filter((x) => x.decision === "import").length} import, ${t.filter((x) => x.decision === "needs_review_possible_duplicate").length} need review, ${t.filter((x) => x.decision === "skip_invalid").length} invalid, ${t.filter((x) => x.decision === "skip_already_migrated").length} already migrated`);
    lines.push(`- journeys: ${u.journeys.filter((x) => x.decision === "import").length} import, ${u.journeys.filter((x) => x.decision === "skip_invalid").length} invalid, ${u.journeys.filter((x) => x.decision === "skip_already_migrated").length} already migrated`);
    lines.push("");
  }
  lines.push("Nothing has been written. Records marked 'need review' are left out unless the plan is rebuilt with --import-possible-duplicates.");
  return lines.join("\n");
}

// ---------------------------------------------------------------- apply

export async function applyPlan(pool: pg.Pool, plan: MigrationPlan, batchId: string) {
  const created: { table: string; id: string }[] = [];
  const results: { uid: string; status: "applied" | "skipped" | "failed"; transactions: number; journeys: number; error?: string }[] = [];
  for (const u of plan.users) {
    if (u.status !== "ready") { results.push({ uid: u.uid, status: "skipped", transactions: 0, journeys: 0 }); continue; }
    const client = await pool.connect();
    const mine: { table: string; id: string }[] = [];
    try {
      await client.query("begin");
      let profileId = u.profile.id;
      if (!profileId) {
        const r = await client.query(
          `insert into profiles (firebase_uid, email, full_name) values ($1, $2, $3) on conflict (firebase_uid) do nothing returning id`,
          [u.uid, u.email, u.email?.split("@")[0] ?? "LECOVA user"],
        );
        if (r.rowCount) { profileId = r.rows[0].id; mine.push({ table: "profiles", id: profileId! }); }
        else profileId = (await client.query(`select id from profiles where firebase_uid = $1`, [u.uid])).rows[0].id;
      }
      let businessId = u.business.id;
      if (!businessId) {
        // Re-check inside the transaction: the user may have onboarded since the plan was made.
        const owned = await client.query(`select business_id from business_members where profile_id = $1 and role = 'owner'`, [profileId]);
        if (owned.rowCount) throw new Error("User created a business after the plan was made; rebuild the plan.");
        const b = await client.query(`insert into businesses (owner_id, name, type) values ($1, $2, 'sole_trader') returning id`, [profileId, u.businessName]);
        businessId = b.rows[0].id as string;
        mine.push({ table: "businesses", id: businessId });
        const m = await client.query(`insert into business_members (business_id, profile_id, role) values ($1, $2, 'owner') returning id`, [businessId, profileId]);
        mine.push({ table: "business_members", id: m.rows[0].id });
      }
      let tCount = 0;
      for (const t of u.transactions) {
        if (t.decision !== "import" || !t.row) continue;
        const r = await client.query(
          `insert into accounting_transactions (business_id, kind, date, description, amount, category, allowable, source, tax_year, client_ref, created_by, notes)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict (business_id, client_ref) do nothing returning id`,
          [businessId, t.row.kind, t.row.date, t.row.description, t.row.amount, t.row.category, t.row.allowable, t.row.source, t.row.taxYear, t.clientRef, profileId, `Imported from the mobile beta (Firestore) in migration ${batchId}.`],
        );
        if (r.rowCount) { mine.push({ table: "accounting_transactions", id: r.rows[0].id }); tCount++; }
      }
      let jCount = 0;
      for (const j of u.journeys) {
        if (j.decision !== "import" || !j.row) continue;
        const r = await client.query(
          `insert into mileage_logs (business_id, date, purpose, miles, amount_claimed, tax_year, is_business, client_ref, notes)
           values ($1,$2,$3,$4,$5,$6,true,$7,$8) on conflict (business_id, client_ref) do nothing returning id`,
          [businessId, j.row.date, j.row.purpose, j.row.miles, j.row.amountClaimed, j.row.taxYear, j.clientRef, `Imported from the mobile beta (Firestore) in migration ${batchId}.`],
        );
        if (r.rowCount) { mine.push({ table: "mileage_logs", id: r.rows[0].id }); jCount++; }
      }
      await client.query(
        `insert into audit_log (business_id, profile_id, action, entity, entity_id, details) values ($1, $2, 'migration.firestore_import', 'business', $3, $4)`,
        [businessId, profileId, businessId, JSON.stringify({ batchId, transactions: tCount, journeys: jCount, snapshotSha256: plan.snapshotSha256 })],
      );
      await client.query("commit");
      created.push(...mine);
      results.push({ uid: u.uid, status: "applied", transactions: tCount, journeys: jCount });
    } catch (e) {
      await client.query("rollback");
      results.push({ uid: u.uid, status: "failed", transactions: 0, journeys: 0, error: e instanceof Error ? e.message : String(e) });
    } finally {
      client.release();
    }
  }
  return { created, results };
}

/** SQL that removes exactly the rows one apply run created (children first). */
export function rollbackSql(batchId: string, created: { table: string; id: string }[]): string {
  const order = ["accounting_transactions", "mileage_logs", "business_members", "businesses", "profiles"];
  const lines = [
    `-- Rollback for LECOVA Firestore migration ${batchId}`,
    `-- Deletes only the rows this run created. Firestore was never changed, so the mobile beta data is intact.`,
    `-- Review before running. Records users added AFTER the migration are not touched, but a business created`,
    `-- by the migration cannot be deleted while such records exist; the statement will then fail safely.`,
    `begin;`,
  ];
  for (const table of order) {
    const ids = created.filter((c) => c.table === table).map((c) => `'${c.id}'`);
    if (ids.length) lines.push(`delete from ${table} where id in (${ids.join(", ")});`);
  }
  lines.push(`delete from audit_log where action = 'migration.firestore_import' and details->>'batchId' = '${batchId}';`, `commit;`, ``);
  return lines.join("\n");
}

// ---------------------------------------------------------------- CLI

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const opts = args(rest);
  if (command === "export") return runExport(opts);
  if (command !== "plan" && command !== "apply") {
    console.log("Usage: firestore-migration <export|plan|apply> [--snapshot file] [--out dir] [--include-uninvited] [--import-possible-duplicates] [--i-have-a-backup]");
    process.exitCode = 1;
    return;
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set.");
  const snapshotPath = resolve(String(opts.snapshot ?? ".data/migration/snapshot.json"));
  const raw = readFileSync(snapshotPath);
  const sha = createHash("sha256").update(raw).digest("hex");
  const snapshot = JSON.parse(raw.toString("utf8")) as Snapshot;
  const outDir = resolve(String(opts.out ?? dirname(snapshotPath)));
  const options = { includeUninvited: Boolean(opts["include-uninvited"]), importPossibleDuplicates: Boolean(opts["import-possible-duplicates"]) };

  if (command === "apply") {
    if (process.env.LECOVA_MIGRATION_APPROVED !== "yes" || !opts["i-have-a-backup"]) {
      throw new Error("Refusing to write. Apply needs LECOVA_MIGRATION_APPROVED=yes and --i-have-a-backup, after the plan has been reviewed and approved.");
    }
  }

  const pool = new pg.Pool({ connectionString: url, max: 2 });
  try {
    // The plan is always rebuilt from the live database, read-only, so apply never acts on a stale plan.
    const client = await pool.connect();
    let plan: MigrationPlan;
    try {
      await client.query("begin transaction read only");
      plan = await buildPlan(client, snapshot, sha, dbLabel(url), options);
      await client.query("rollback");
    } finally {
      client.release();
    }
    const stamp = plan.createdAt.replace(/[:.]/g, "-");
    writeJson(join(outDir, `plan-${stamp}.json`), plan);
    writeFileSync(join(outDir, `plan-${stamp}.md`), planSummary(plan), { mode: 0o600 });
    console.log(planSummary(plan));
    console.log(`\nPlan written to ${join(outDir, `plan-${stamp}.json`)}`);
    if (command === "plan") return;

    const batchId = `mig-${stamp}-${randomUUID().slice(0, 8)}`;
    const { created, results } = await applyPlan(pool, plan, batchId);
    const rollbackPath = join(outDir, `rollback-${batchId}.sql`);
    writeFileSync(rollbackPath, rollbackSql(batchId, created), { mode: 0o600 });
    writeJson(join(outDir, `result-${batchId}.json`), { batchId, results });
    console.log(`\nApplied batch ${batchId}:`);
    for (const r of results) console.log(`- ${r.uid}: ${r.status}${r.error ? ` (${r.error})` : ""}, ${r.transactions} transaction(s), ${r.journeys} journey(s)`);
    console.log(`Rollback SQL: ${rollbackPath}`);
    if (results.some((r) => r.status === "failed")) process.exitCode = 2;
  } finally {
    await pool.end();
  }
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]).endsWith("firestore-migration.ts");
if (invokedDirectly) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  });
}
