/**
 * Firestore (mobile beta) -> Supabase migration for LECOVA.
 *
 * Firestore holds, per Firebase user: users/{uid} {email, businessName},
 * users/{uid}/transactions and users/{uid}/mileage (see firestore.rules).
 *
 * Steps. Nothing is written until a person has read the plan and approved:
 *
 *   export    Read-only (GET requests). Same as firestore-migration.ts export.
 *   plan      Dry run. Reads the snapshot and the Supabase database inside a
 *             READ ONLY transaction and writes a plan: per person, what would
 *             be created, reused, skipped or needs a decision. No writes.
 *   apply     Refuses unless LECOVA_MIGRATION_APPROVED=yes, --i-have-a-backup
 *             and --project-ref <ref> (which must match both the API URL and the
 *             database URL, so another Supabase project such as LHR can never be
 *             written by mistake; local 127.0.0.1 is allowed for testing). Per person:
 *               1. puts the email on the beta invite list (no email is sent);
 *               2. creates a Supabase Auth account, email marked confirmed, with no
 *                  password given (Supabase then sets a random one that nobody
 *                  knows). Nobody can sign in until the person chooses a password
 *                  through a reset link sent to that mailbox, so this grants no
 *                  access to anyone who doesn't control the address;
 *               3. in one database transaction: the business (as create_business
 *                  would), the owner membership, the records (client_ref
 *                  "fs:<firestore id>", so a re-run skips them) and an audit entry.
 *             Writes a rollback file listing every row and account it created.
 *   rollback  Removes exactly what one apply run created, per person, and only if
 *             that person has added nothing since. Needs the same approval flags.
 *
 * Firestore and Firebase Auth are never modified. Passwords are not copied:
 * Firebase's password hashes would need the project's secret hash key, and are
 * not needed when each person sets a new password from a reset link.
 *
 * The snapshot, plan and rollback files contain personal data (emails, and the
 * snapshot financial records): keep them in .data/ (git-ignored), mode 600, and
 * delete them after the migration.
 *
 * Usage (repo root):
 *   pnpm --filter @workspace/scripts migrate:supabase plan     --snapshot .data/migration/snapshot.json
 *   pnpm --filter @workspace/scripts migrate:supabase apply    --plan .data/migration/supabase-plan.json --project-ref <ref> --i-have-a-backup
 *   pnpm --filter @workspace/scripts migrate:supabase rollback --file .data/migration/supabase-rollback-<batch>.json --project-ref <ref> --i-have-a-backup
 * Environment: SUPABASE_DB_URL (plan, apply, rollback); SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY (apply, rollback; operator machine only, never an app).
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import pg from "pg";
import {
  args,
  dbLabel,
  duplicateKey,
  normEmail,
  planRecords,
  runExport,
  str,
  writeJson,
  type ExistingRecords,
  type PlannedJourney,
  type PlannedTransaction,
  type Snapshot,
} from "./firestore-migration";

// ---------------------------------------------------------------- types

export interface SupabaseUserPlan {
  uid: string;
  email: string | null;
  businessName: string;
  status: "ready" | "blocked";
  blockers: string[];
  warnings: string[];
  invite: { action: "create" | "reuse" };
  account: { action: "create" | "reuse"; id?: string };
  business: { action: "create" | "reuse"; id?: string; name: string };
  transactions: PlannedTransaction[];
  journeys: PlannedJourney[];
}
export interface SupabaseMigrationPlan {
  format: "lecova-supabase-migration-plan/1";
  createdAt: string;
  snapshotSha256: string;
  database: string;
  options: { importPossibleDuplicates: boolean };
  totals: Record<string, number>;
  users: SupabaseUserPlan[];
}
export type Created = { kind: "invite" | "auth_user" | "business" | "business_member" | "transaction" | "journey" | "audit"; id: string; uid: string };
export interface RollbackFile {
  format: "lecova-supabase-rollback/1";
  batchId: string;
  database: string;
  createdAt: string;
  created: Created[];
}

const MIGRATION_VIA = "migration.firestore";
/**
 * Records keep their Firestore id as client_ref, so a re-run skips them. Supabase
 * requires 8-80 characters; "firestore:" plus any id clears the minimum.
 */
export const CLIENT_REF_PREFIX = "firestore:";

// ---------------------------------------------------------------- safety

/** True for a local stack (127.0.0.1 / localhost). */
const isLocal = (host: string) => host === "127.0.0.1" || host === "localhost" || host === "::1";

/**
 * Apply/rollback may only touch the project named on the command line. Both the
 * API URL and the database URL must point at it (or both be local).
 */
export function checkTarget(projectRef: string | undefined, apiUrl: string, dbUrl: string): string {
  const api = new URL(apiUrl);
  const db = new URL(dbUrl);
  if (isLocal(api.hostname) && isLocal(db.hostname)) return "local";
  if (!projectRef || !/^[a-z0-9]{20}$/.test(projectRef)) throw new Error("Give --project-ref <20-character Supabase project ref> for a hosted project.");
  if (api.hostname !== `${projectRef}.supabase.co`) throw new Error(`SUPABASE_URL is not project ${projectRef}. Refusing.`);
  const dbMatches = db.hostname === `db.${projectRef}.supabase.co` || decodeURIComponent(db.username) === `postgres.${projectRef}`;
  if (!dbMatches) throw new Error(`SUPABASE_DB_URL is not project ${projectRef}. Refusing.`);
  return projectRef;
}

function requireApproval(opts: Record<string, string | boolean>) {
  if (process.env.LECOVA_MIGRATION_APPROVED !== "yes") throw new Error("Refusing to write: set LECOVA_MIGRATION_APPROVED=yes only for the approved run.");
  if (opts["i-have-a-backup"] !== true) throw new Error("Refusing to write: confirm a fresh backup of the Supabase database with --i-have-a-backup.");
}

// ---------------------------------------------------------------- plan (read-only)

async function existingRecords(client: pg.ClientBase, businessId: string): Promise<ExistingRecords> {
  const out: ExistingRecords = { transactionRefs: new Set(), transactionKeys: new Set(), journeyRefs: new Set() };
  const tx = await client.query(
    `select client_ref, date::text as date, amount::text as amount, description from public.accounting_transactions where business_id = $1 and deleted_at is null`,
    [businessId],
  );
  for (const r of tx.rows) {
    if (r.client_ref) out.transactionRefs.add(r.client_ref);
    out.transactionKeys.add(duplicateKey(r.date, Number(r.amount).toFixed(2), r.description));
  }
  const jr = await client.query(`select client_ref from public.mileage_logs where business_id = $1 and client_ref is not null`, [businessId]);
  for (const r of jr.rows) out.journeyRefs.add(r.client_ref);
  return out;
}

export async function buildSupabasePlan(
  client: pg.ClientBase,
  snapshot: Snapshot,
  snapshotSha256: string,
  database: string,
  options: SupabaseMigrationPlan["options"],
): Promise<SupabaseMigrationPlan> {
  if (snapshot.format !== "lecova-firestore-snapshot/1") throw new Error("Unrecognised snapshot format.");
  const users: SupabaseUserPlan[] = [];
  const seen = new Map<string, string>();
  await client.query("begin read only");
  try {
    for (const u of snapshot.users) {
      const email = normEmail(u.profile?.email);
      const businessName = str(u.profile?.businessName, 120) || (email ? `${email.split("@")[0]}'s business` : "My business");
      const blockers: string[] = [];
      const warnings: string[] = [];
      if (!u.profile) warnings.push("No Firestore profile document; the business name is a placeholder.");
      if (!email) blockers.push("No email address in the Firestore profile, so there is no one to invite.");
      if (email && seen.has(email)) blockers.push(`Same email as Firebase user ${seen.get(email)}; decide which account's records are kept.`);
      if (email) seen.set(email, u.uid);
      warnings.push("Firestore has no business type; the business is created as a sole trader, which the person can change in Settings.");

      let invite: SupabaseUserPlan["invite"] = { action: "create" };
      let account: SupabaseUserPlan["account"] = { action: "create" };
      let business: SupabaseUserPlan["business"] = { action: "create", name: businessName };
      let existing: ExistingRecords = { transactionRefs: new Set(), transactionKeys: new Set(), journeyRefs: new Set() };

      if (email) {
        const inv = await client.query(`select revoked from public.beta_invites where email = $1`, [email]);
        if (inv.rowCount) {
          invite = { action: "reuse" };
          if (inv.rows[0].revoked) blockers.push("This email's beta invite has been revoked.");
        }
        const acc = await client.query(`select id from auth.users where lower(email) = $1`, [email]);
        if (acc.rowCount) {
          account = { action: "reuse", id: acc.rows[0].id };
          warnings.push("This person already has a Supabase account; it is reused and its password is unchanged.");
          const owned = await client.query(
            `select b.id, b.name from public.business_members m join public.businesses b on b.id = m.business_id
              where m.profile_id = $1 and m.role = 'owner' order by b.created_at`,
            [acc.rows[0].id],
          );
          if (owned.rowCount && owned.rowCount > 1) blockers.push(`This person owns ${owned.rowCount} businesses in Supabase; choose which one receives the Firestore records.`);
          else if (owned.rowCount === 1) {
            business = { action: "reuse", id: owned.rows[0].id, name: owned.rows[0].name };
            warnings.push(`Records would be added to their existing business "${owned.rows[0].name}".`);
            existing = await existingRecords(client, owned.rows[0].id);
          }
        }
      }

      const { transactions, journeys } = planRecords(u, existing, options.importPossibleDuplicates, CLIENT_REF_PREFIX, 80);
      users.push({
        uid: u.uid,
        email,
        businessName,
        status: blockers.length ? "blocked" : "ready",
        blockers,
        warnings,
        invite,
        account,
        business,
        transactions,
        journeys,
      });
    }
  } finally {
    await client.query("rollback");
  }

  const count = (f: (u: SupabaseUserPlan) => number) => users.reduce((n, u) => n + f(u), 0);
  const ready = (u: SupabaseUserPlan) => u.status === "ready";
  const totals = {
    users: users.length,
    usersReady: users.filter(ready).length,
    usersBlocked: users.filter((u) => !ready(u)).length,
    accountsToCreate: users.filter((u) => ready(u) && u.account.action === "create").length,
    invitesToCreate: users.filter((u) => ready(u) && u.invite.action === "create").length,
    transactionsToImport: count((u) => (ready(u) ? u.transactions.filter((t) => t.decision === "import").length : 0)),
    transactionsNeedingReview: count((u) => u.transactions.filter((t) => t.decision === "needs_review_possible_duplicate").length),
    transactionsInvalid: count((u) => u.transactions.filter((t) => t.decision === "skip_invalid").length),
    transactionsAlreadyMigrated: count((u) => u.transactions.filter((t) => t.decision === "skip_already_migrated").length),
    journeysToImport: count((u) => (ready(u) ? u.journeys.filter((j) => j.decision === "import").length : 0)),
    journeysInvalid: count((u) => u.journeys.filter((j) => j.decision === "skip_invalid").length),
    journeysAlreadyMigrated: count((u) => u.journeys.filter((j) => j.decision === "skip_already_migrated").length),
  };
  return { format: "lecova-supabase-migration-plan/1", createdAt: new Date().toISOString(), snapshotSha256, database, options, totals, users };
}

/** Human summary: emails and counts only, never amounts or descriptions. */
export function supabasePlanSummary(plan: SupabaseMigrationPlan): string {
  const lines = [
    "# LECOVA Firestore → Supabase migration plan (dry run)",
    "",
    `Database: ${plan.database}  ·  Snapshot SHA-256: ${plan.snapshotSha256.slice(0, 16)}…  ·  ${plan.createdAt}`,
    "",
    ...Object.entries(plan.totals).map(([k, v]) => `- ${k}: ${v}`),
    "",
  ];
  for (const u of plan.users) {
    lines.push(`## ${u.email ?? "(no email)"} — ${u.status.toUpperCase()}`);
    lines.push(`Firebase uid ${u.uid}; invite: ${u.invite.action}; account: ${u.account.action}; business: ${u.business.action} "${u.business.name}"`);
    for (const b of u.blockers) lines.push(`- BLOCKER: ${b}`);
    for (const w of u.warnings) lines.push(`- warning: ${w}`);
    const t = (d: string) => u.transactions.filter((x) => x.decision === d).length;
    const j = (d: string) => u.journeys.filter((x) => x.decision === d).length;
    lines.push(`- transactions: ${t("import")} to import, ${t("needs_review_possible_duplicate")} possible duplicates (not imported unless approved), ${t("skip_invalid")} invalid, ${t("skip_already_migrated")} already copied`);
    lines.push(`- journeys: ${j("import")} to import, ${j("skip_invalid")} invalid, ${j("skip_already_migrated")} already copied`);
    for (const x of [...u.transactions, ...u.journeys].filter((x) => x.decision === "skip_invalid")) lines.push(`  - skipped ${x.firestoreId}: ${x.reasons.join(" ")}`);
    lines.push("");
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------- Auth admin (operator only)

export interface AuthAdmin {
  createUser(email: string, businessName: string): Promise<string>;
  deleteUser(id: string): Promise<void>;
}
export function authAdmin(apiUrl: string, serviceKey: string): AuthAdmin {
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" };
  const base = apiUrl.replace(/\/+$/, "");
  return {
    async createUser(email, businessName) {
      const res = await fetch(`${base}/auth/v1/admin/users`, {
        method: "POST",
        headers,
        // No password given (Supabase sets a random one nobody knows): the person
        // chooses one from a reset link sent to this address.
        body: JSON.stringify({ email, email_confirm: true, user_metadata: { business_name: businessName, migrated_from: "firestore" } }),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; msg?: string; message?: string; error_code?: string };
      if (!res.ok || !body.id) throw new Error(`Could not create the Supabase account (${res.status} ${body.error_code ?? ""} ${body.msg ?? body.message ?? ""}).`.replace(/\s+/g, " "));
      return body.id;
    },
    async deleteUser(id) {
      const res = await fetch(`${base}/auth/v1/admin/users/${id}`, { method: "DELETE", headers });
      if (!res.ok && res.status !== 404) throw new Error(`Could not delete Supabase account ${id} (${res.status}).`);
    },
  };
}

// ---------------------------------------------------------------- apply

export async function applySupabasePlan(pool: pg.Pool, admin: AuthAdmin, plan: SupabaseMigrationPlan, batchId: string) {
  if (plan.format !== "lecova-supabase-migration-plan/1") throw new Error("Unrecognised plan format.");
  const created: Created[] = [];
  const results: { uid: string; status: "applied" | "skipped" | "failed"; transactions: number; journeys: number; error?: string }[] = [];
  const note = `Imported from the mobile beta (Firestore) in migration ${batchId}.`;

  for (const u of plan.users) {
    if (u.status !== "ready" || !u.email) { results.push({ uid: u.uid, status: "skipped", transactions: 0, journeys: 0 }); continue; }
    const mine: Created[] = [];
    try {
      // 1. Invite (committed on its own: the sign-up hook checks it when the account is created).
      const inv = await pool.query(
        `insert into public.beta_invites (email, note) values ($1, $2) on conflict (email) do nothing returning id`,
        [u.email, `Mobile beta (Firebase) user, migration ${batchId}`],
      );
      if (inv.rowCount) mine.push({ kind: "invite", id: inv.rows[0].id, uid: u.uid });
      const revoked = await pool.query(`select revoked from public.beta_invites where email = $1`, [u.email]);
      if (revoked.rows[0]?.revoked) throw new Error("The invite was revoked after the plan was made; rebuild the plan.");

      // 2. Account (reuse one that exists now, even if the plan said create).
      let accountId: string | undefined = (await pool.query(`select id from auth.users where lower(email) = $1`, [u.email])).rows[0]?.id;
      if (accountId && u.account.action === "create") throw new Error("A Supabase account appeared for this email after the plan was made; rebuild the plan.");
      if (!accountId) {
        accountId = await admin.createUser(u.email, u.businessName);
        mine.push({ kind: "auth_user", id: accountId, uid: u.uid });
      }

      // 3. Business and records, all or nothing.
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query(`select private.set_via($1)`, [MIGRATION_VIA]);
        const profile = await client.query(`select id from public.profiles where id = $1`, [accountId]);
        if (!profile.rowCount) throw new Error("The account has no LECOVA profile (the sign-up trigger did not run).");

        let businessId = u.business.id;
        const owned = await client.query(`select business_id from public.business_members where profile_id = $1 and role = 'owner'`, [accountId]);
        if (!businessId && owned.rowCount) throw new Error("This person created a business after the plan was made; rebuild the plan.");
        if (businessId && !owned.rows.some((r) => r.business_id === businessId)) throw new Error("The planned business no longer belongs to this person; rebuild the plan.");
        if (!businessId) {
          // Same values create_business uses for a sole trader with no other details.
          const b = await client.query(
            `insert into public.businesses (owner_id, name, type, activities, vat_registered, tax_region, financial_year_start_month, financial_year_start_day, invoice_prefix, default_payment_terms_days)
             values ($1, $2, 'sole_trader', '[]'::jsonb, false, 'england_wales_ni', 4, 6, 'INV', 30) returning id`,
            [accountId, u.businessName],
          );
          businessId = b.rows[0].id as string;
          mine.push({ kind: "business", id: businessId, uid: u.uid });
          const m = await client.query(`insert into public.business_members (business_id, profile_id, role) values ($1, $2, 'owner') returning id`, [businessId, accountId]);
          mine.push({ kind: "business_member", id: m.rows[0].id, uid: u.uid });
        }

        let tCount = 0;
        for (const t of u.transactions) {
          if (t.decision !== "import" || !t.row) continue;
          const r = await client.query(
            `insert into public.accounting_transactions (business_id, kind, date, description, amount, category, allowable, source, tax_year, client_ref, created_by, notes)
             values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) on conflict (business_id, client_ref) do nothing returning id`,
            [businessId, t.row.kind, t.row.date, t.row.description, t.row.amount, t.row.category, t.row.allowable, t.row.source, t.row.taxYear, t.clientRef, accountId, note],
          );
          if (r.rowCount) { mine.push({ kind: "transaction", id: r.rows[0].id, uid: u.uid }); tCount++; }
        }
        let jCount = 0;
        for (const j of u.journeys) {
          if (j.decision !== "import" || !j.row) continue;
          const r = await client.query(
            `insert into public.mileage_logs (business_id, date, purpose, miles, amount_claimed, tax_year, is_business, client_ref, notes)
             values ($1,$2,$3,$4,$5,$6,true,$7,$8) on conflict (business_id, client_ref) do nothing returning id`,
            [businessId, j.row.date, j.row.purpose, j.row.miles, j.row.amountClaimed, j.row.taxYear, j.clientRef, note],
          );
          if (r.rowCount) { mine.push({ kind: "journey", id: r.rows[0].id, uid: u.uid }); jCount++; }
        }
        const a = await client.query(
          `insert into public.audit_log (business_id, profile_id, action, entity, entity_id, details) values ($1, $2, 'migration.firestore_import', 'business', $3, $4) returning id`,
          [businessId, accountId, businessId, JSON.stringify({ batchId, transactions: tCount, journeys: jCount, snapshotSha256: plan.snapshotSha256 })],
        );
        mine.push({ kind: "audit", id: a.rows[0].id, uid: u.uid });
        await client.query("commit");
        results.push({ uid: u.uid, status: "applied", transactions: tCount, journeys: jCount });
      } catch (e) {
        await client.query("rollback");
        // Keep only what was committed (invite, account) so the rollback file can remove it.
        mine.splice(0, mine.length, ...mine.filter((c) => c.kind === "invite" || c.kind === "auth_user"));
        throw e;
      } finally {
        client.release();
      }
    } catch (e) {
      results.push({ uid: u.uid, status: "failed", transactions: 0, journeys: 0, error: e instanceof Error ? e.message : String(e) });
    } finally {
      created.push(...mine);
    }
  }
  return { created, results };
}

// ---------------------------------------------------------------- rollback

/** Every foreign key that points at public.<table>(id): [referencing table, column]. */
async function referencesTo(client: pg.ClientBase, table: string): Promise<[string, string][]> {
  const r = await client.query(
    `select c.conrelid::regclass::text as tbl, a.attname as col
       from pg_constraint c
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      where c.contype = 'f' and c.confrelid = $1::regclass`,
    [`public.${table}`],
  );
  return r.rows.map((x) => [x.tbl, x.col]);
}

/**
 * Removes what one apply run created, person by person. A person is left
 * untouched (and reported) if anything that the run did not create now points at
 * their migrated business or account, for example a record added since.
 */
export async function rollbackSupabase(pool: pg.Pool, admin: AuthAdmin, file: RollbackFile) {
  if (file.format !== "lecova-supabase-rollback/1") throw new Error("Unrecognised rollback file.");
  const results: { uid: string; status: "rolled_back" | "kept"; reason?: string }[] = [];
  const uids = [...new Set(file.created.map((c) => c.uid))];
  for (const uid of uids) {
    const mine = file.created.filter((c) => c.uid === uid);
    const ids = (kind: Created["kind"]) => mine.filter((c) => c.kind === kind).map((c) => c.id);
    const ours = new Set(mine.map((c) => c.id));
    const businesses = ids("business");
    const accounts = ids("auth_user");
    const client = await pool.connect();
    try {
      await client.query("begin");
      // Anything not created by this run that points at a business or account it created?
      // The audit log is excluded: its entries about these rows are removed with them.
      for (const [table, targets] of [["businesses", businesses], ["profiles", accounts]] as const) {
        if (!targets.length) continue;
        for (const [tbl, col] of await referencesTo(client, table)) {
          if (tbl === "audit_log" || tbl === "public.audit_log") continue;
          const hasId = (await client.query(`select 1 from pg_attribute where attrelid = $1::regclass and attname = 'id' and not attisdropped`, [tbl])).rowCount;
          // Tables without an id column never receive rows from the migration: any row there is someone else's.
          const r = await client.query(hasId ? `select id::text from ${tbl} where ${col} = any($1::uuid[])` : `select null::text as id from ${tbl} where ${col} = any($1::uuid[])`, [targets]);
          const others = r.rows.filter((row) => row.id === null || (!ours.has(row.id) && !targets.includes(row.id)));
          if (others.length) throw new Error(`kept: ${others.length} row(s) in ${tbl} were added after the migration.`);
        }
      }
      const reusedBusinesses = (
        await client.query(
          `select distinct business_id::text as id from public.accounting_transactions where id = any($1::uuid[])
           union select distinct business_id::text from public.mileage_logs where id = any($2::uuid[])`,
          [ids("transaction"), ids("journey")],
        )
      ).rows.map((r) => r.id as string).filter((b) => !businesses.includes(b));

      // Undo without the row-level audit triggers (they would log each delete against a
      // business that is being removed). Only rows this run created are deleted.
      await client.query("set local session_replication_role = replica");
      const created = [...ids("transaction"), ...ids("journey"), ...ids("business_member"), ...businesses, ...ids("invite")];
      await client.query(`delete from public.audit_log where id = any($1::uuid[]) or entity_id = any($2::text[])`, [ids("audit"), created]);
      await client.query(`delete from public.accounting_transactions where id = any($1::uuid[])`, [ids("transaction")]);
      await client.query(`delete from public.mileage_logs where id = any($1::uuid[])`, [ids("journey")]);
      await client.query(`delete from public.business_members where id = any($1::uuid[])`, [ids("business_member")]);
      await client.query(`delete from public.audit_log where business_id = any($1::uuid[])`, [businesses]);
      await client.query(`delete from public.businesses where id = any($1::uuid[])`, [businesses]);
      await client.query(`delete from public.audit_log where profile_id = any($1::uuid[])`, [accounts]);
      await client.query(`delete from public.profiles where id = any($1::uuid[])`, [accounts]);
      await client.query(`delete from public.beta_invites where id = any($1::uuid[])`, [ids("invite")]);
      await client.query("set local session_replication_role = origin");
      // A business that existed before keeps one entry saying the imported records were removed.
      for (const b of reusedBusinesses) {
        await client.query(
          `insert into public.audit_log (business_id, action, entity, entity_id, details) values ($1::uuid, 'migration.firestore_rollback', 'business', $1::text, $2)`,
          [b, JSON.stringify({ batchId: file.batchId, transactionsRemoved: ids("transaction").length, journeysRemoved: ids("journey").length })],
        );
      }
      await client.query("commit");
      for (const a of accounts) await admin.deleteUser(a);
      results.push({ uid, status: "rolled_back" });
    } catch (e) {
      await client.query("rollback");
      const msg = e instanceof Error ? e.message : String(e);
      results.push({ uid, status: "kept", reason: msg.replace(/^kept: /, "") });
    } finally {
      client.release();
    }
  }
  return results;
}

// ---------------------------------------------------------------- CLI

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const opts = args(rest);
  const dbUrl = process.env.SUPABASE_DB_URL;
  if (command === "export") return runExport(opts);
  if (!dbUrl) throw new Error("Set SUPABASE_DB_URL (the Supabase database connection string).");
  const database = dbLabel(dbUrl);
  const dataDir = resolve(".data/migration");

  if (command === "plan") {
    const path = resolve(String(opts.snapshot ?? join(dataDir, "snapshot.json")));
    const raw = readFileSync(path);
    const client = new pg.Client({ connectionString: dbUrl });
    await client.connect();
    try {
      const plan = await buildSupabasePlan(client, JSON.parse(raw.toString()), createHash("sha256").update(raw).digest("hex"), database, {
        importPossibleDuplicates: opts["import-possible-duplicates"] === true,
      });
      const out = resolve(String(opts.out ?? join(dirname(path), "supabase-plan.json")));
      writeJson(out, plan);
      const summary = supabasePlanSummary(plan);
      writeFileSync(out.replace(/\.json$/, ".md"), summary, { mode: 0o600 });
      console.log(summary);
      console.log(`\nPlan written to ${out}. Nothing was changed.`);
    } finally {
      await client.end();
    }
    return;
  }

  if (command === "apply" || command === "rollback") {
    requireApproval(opts);
    const apiUrl = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!apiUrl || !key) throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (operator machine only).");
    const target = checkTarget(typeof opts["project-ref"] === "string" ? opts["project-ref"] : undefined, apiUrl, dbUrl);
    const pool = new pg.Pool({ connectionString: dbUrl, max: 2 });
    const admin = authAdmin(apiUrl, key);
    try {
      if (command === "apply") {
        const plan = JSON.parse(readFileSync(resolve(String(opts.plan ?? join(dataDir, "supabase-plan.json"))), "utf8")) as SupabaseMigrationPlan;
        if (plan.database !== database) throw new Error(`The plan was made for ${plan.database}, not ${database}. Rebuild it.`);
        const batchId = `fs-${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}`;
        const { created, results } = await applySupabasePlan(pool, admin, plan, batchId);
        const file: RollbackFile = { format: "lecova-supabase-rollback/1", batchId, database, createdAt: new Date().toISOString(), created };
        const out = join(dataDir, `supabase-rollback-${batchId}.json`);
        writeJson(out, file);
        console.table(results.map((r) => ({ ...r, uid: r.uid.slice(0, 8) + "…" })));
        console.log(`Target ${target}. Batch ${batchId}. Rollback file: ${out}`);
        if (results.some((r) => r.status === "failed")) process.exitCode = 1;
      } else {
        const file = JSON.parse(readFileSync(resolve(String(opts.file)), "utf8")) as RollbackFile;
        if (file.database !== database) throw new Error(`The rollback file is for ${file.database}, not ${database}.`);
        const results = await rollbackSupabase(pool, admin, file);
        console.table(results.map((r) => ({ ...r, uid: r.uid.slice(0, 8) + "…" })));
        if (results.some((r) => r.status === "kept")) process.exitCode = 1;
      }
    } finally {
      await pool.end();
    }
    return;
  }
  throw new Error("Usage: firestore-to-supabase.ts export|plan|apply|rollback [options]  (see the file header)");
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]).endsWith("firestore-to-supabase.ts");
if (invokedDirectly) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
