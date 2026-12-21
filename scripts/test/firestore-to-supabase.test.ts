/**
 * Firestore -> Supabase migration, tested against the LOCAL Supabase stack with a
 * synthetic snapshot only. Refuses any database or API that is not 127.0.0.1.
 * Needs a fresh `supabase db reset` (dummy seed users) and:
 *   SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY  (local keys from `supabase status`)
 * Run: node --import tsx --test test/firestore-to-supabase.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import {
  applySupabasePlan,
  authAdmin,
  buildSupabasePlan,
  checkTarget,
  rollbackSupabase,
  supabasePlanSummary,
  type RollbackFile,
  type SupabaseMigrationPlan,
} from "../src/firestore-to-supabase.ts";
import type { Snapshot } from "../src/firestore-migration.ts";

const DB = process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const API = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const ANON = process.env.SUPABASE_ANON_KEY ?? "";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (new URL(DB).hostname !== "127.0.0.1" || new URL(API).hostname !== "127.0.0.1") throw new Error("Refusing: this test only runs against a local Supabase stack.");
if (!ANON || !SERVICE) throw new Error("Set SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY (local keys).");

const NEW = "fs.rider.two@lecova.test";
const REVOKED = "fs.revoked@lecova.test";
const ALICE = "alice.rider@lecova.test";
const ALICE_BIZ = "aaaaaaaa-0000-4000-8000-000000000001";

const snapshot: Snapshot = {
  format: "lecova-firestore-snapshot/1",
  projectId: "synthetic",
  exportedAt: "2026-12-21T00:00:00Z",
  users: [
    {
      uid: "fs-new",
      profile: { email: "FS.Rider.Two@lecova.test", businessName: "Rider Two Deliveries" },
      transactions: [
        { id: "n1", date: "2026-05-01", kind: "income", description: "Weekly payout", category: "Sales", amountPence: 41250, allowable: false, source: "Bank", taxYear: "2026-27" },
        { id: "n2", date: "2026-05-02", kind: "expense", description: "Phone mount", category: "Equipment", amountPence: 1999, allowable: true, source: "", taxYear: "2025-26" },
        { id: "n3", date: "2026-05-02", kind: "expense", description: "phone mount", category: "Equipment", amountPence: 1999, allowable: true, source: "", taxYear: "2026-27" },
        { id: "n4", date: "2026-02-30", kind: "expense", description: "Bad date", category: "Other", amountPence: 100, allowable: true, source: "", taxYear: "2025-26" },
      ],
      mileage: [
        { id: "x".repeat(75), date: "2026-05-05", purpose: "Id too long for a reference", miles: 1, amountPence: 45, taxYear: "2026-27" },
        { id: "m1", date: "2026-05-03", purpose: "Depot run", miles: 12.5, amountPence: 563, taxYear: "2026-27" },
        { id: "m2", date: "2026-05-04", purpose: "", miles: 3, amountPence: 135, taxYear: "2026-27" },
      ],
    },
    {
      uid: "fs-alice",
      profile: { email: ALICE, businessName: "Alice from Firestore" },
      transactions: [{ id: "a1", date: "2026-06-01", kind: "expense", description: "FS migrated helmet", category: "Equipment", amountPence: 4500, allowable: true, source: "", taxYear: "2026-27" }],
      mileage: [],
    },
    { uid: "fs-noemail", profile: { businessName: "Nameless" }, transactions: [], mileage: [] },
    { uid: "fs-dup", profile: { email: NEW, businessName: "Same email" }, transactions: [], mileage: [] },
    { uid: "fs-revoked", profile: { email: REVOKED, businessName: "Revoked" }, transactions: [], mileage: [] },
  ],
};

const pool = new pg.Pool({ connectionString: DB, max: 3 });
const admin = authAdmin(API, SERVICE);
const q = async (sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows;
const count = async (sql: string, p: unknown[] = []) => Number((await q(sql, p))[0].n);

async function signIn(email: string, password: string) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
  return { status: r.status, body: (await r.json()) as { access_token?: string; error_code?: string } };
}

async function plan(): Promise<SupabaseMigrationPlan> {
  const c = await pool.connect();
  try {
    return await buildSupabasePlan(c, snapshot, "test-sha", "local", { importPossibleDuplicates: false });
  } finally {
    c.release();
  }
}

test("Firestore -> Supabase migration on local dummy data", async (t) => {
  // Fixture: one revoked invite. Leftovers from an interrupted earlier run are removed first.
  await q(`delete from public.beta_invites where email = $1`, [REVOKED]);
  const auditBefore = await count(`select count(*) n from public.audit_log`);
  const [fixture] = await q(`insert into public.beta_invites (email, note, revoked) values ($1, 'test fixture', true) returning id`, [REVOKED]);
  const aliceBefore = await count(`select count(*) n from public.accounting_transactions where business_id = $1`, [ALICE_BIZ]);

  let p!: SupabaseMigrationPlan;
  await t.test("plan is a dry run with the right decisions", async () => {
    const usersBefore = await count(`select count(*) n from auth.users`);
    p = await plan();
    assert.equal(await count(`select count(*) n from auth.users`), usersBefore, "plan created no accounts");
    assert.equal(await count(`select count(*) n from public.audit_log`), auditBefore + 1, "plan wrote nothing (the +1 is the test's own revoked-invite fixture)");
    const by = Object.fromEntries(p.users.map((u) => [u.uid, u]));
    assert.equal(by["fs-new"]!.status, "ready");
    assert.equal(by["fs-new"]!.email, NEW, "email normalised to lower case");
    assert.deepEqual([by["fs-new"]!.invite.action, by["fs-new"]!.account.action, by["fs-new"]!.business.action], ["create", "create", "create"]);
    assert.deepEqual(by["fs-new"]!.transactions.map((x) => x.decision), ["import", "import", "needs_review_possible_duplicate", "skip_invalid"]);
    assert.deepEqual(by["fs-new"]!.journeys.map((x) => x.decision), ["skip_invalid", "import", "skip_invalid"]);
    assert.equal(by["fs-alice"]!.status, "ready");
    assert.deepEqual([by["fs-alice"]!.account.action, by["fs-alice"]!.business.action, by["fs-alice"]!.business.id], ["reuse", "reuse", ALICE_BIZ]);
    assert.equal(by["fs-noemail"]!.status, "blocked");
    assert.equal(by["fs-dup"]!.status, "blocked");
    assert.match(by["fs-dup"]!.blockers.join(" "), /Same email as Firebase user fs-new/);
    assert.equal(by["fs-revoked"]!.status, "blocked");
    assert.match(by["fs-revoked"]!.blockers.join(" "), /revoked/);
    assert.equal(p.totals.usersReady, 2);
    assert.equal(p.totals.accountsToCreate, 1);
    assert.equal(p.totals.transactionsToImport, 3);
    assert.equal(p.totals.journeysToImport, 1);
    const summary = supabasePlanSummary(p);
    assert.doesNotMatch(summary, /Phone mount|Weekly payout|412\.50/, "summary carries no amounts or descriptions");
  });

  let rb!: RollbackFile;
  await t.test("apply creates invite, account with no known password, business and records", async () => {
    const { created, results } = await applySupabasePlan(pool, admin, p, "test-batch-1");
    rb = { format: "lecova-supabase-rollback/1", batchId: "test-batch-1", database: "local", createdAt: "", created };
    assert.deepEqual(results.map((r) => [r.uid, r.status]), [["fs-new", "applied"], ["fs-alice", "applied"], ["fs-noemail", "skipped"], ["fs-dup", "skipped"], ["fs-revoked", "skipped"]]);
    const [acc] = await q(`select id, email_confirmed_at is not null as confirmed, raw_user_meta_data->>'migrated_from' as source from auth.users where email = $1`, [NEW]);
    assert.ok(acc, "account created");
    assert.equal(acc.confirmed, true);
    assert.equal(acc.source, "firestore");
    const [inv] = await q(`select accepted_at is not null as accepted from public.beta_invites where email = $1`, [NEW]);
    assert.equal(inv.accepted, true, "on the invite list, marked accepted when the profile was created");
    const [biz] = await q(`select b.id, b.name, b.type, m.role from public.businesses b join public.business_members m on m.business_id = b.id where b.owner_id = $1`, [acc.id]);
    assert.deepEqual([biz.name, biz.type, biz.role], ["Rider Two Deliveries", "sole_trader", "owner"]);
    const tx = await q(`select client_ref, amount::text, tax_year, allowable from public.accounting_transactions where business_id = $1 order by client_ref`, [biz.id]);
    assert.deepEqual(tx.map((r) => [r.client_ref, r.amount, r.tax_year]), [["firestore:n1", "412.50", "2026-27"], ["firestore:n2", "19.99", "2026-27"]], "tax year taken from the date");
    assert.equal(tx[0].allowable, false, "income is never allowable");
    assert.equal(await count(`select count(*) n from public.mileage_logs where business_id = $1 and client_ref = 'firestore:m1'`, [biz.id]), 1);
    assert.equal(await count(`select count(*) n from public.accounting_transactions where business_id = $1 and client_ref = 'firestore:a1'`, [ALICE_BIZ]), 1);
    assert.equal(await count(`select count(*) n from public.audit_log where action = 'migration.firestore_import' and details->>'batchId' = 'test-batch-1'`), 2);
    assert.equal(await count(`select count(*) n from auth.users where email = $1`, [REVOKED]), 0, "blocked people get nothing");
  });

  await t.test("nobody can sign in to the new account without the mailbox; a reset link restores access", async () => {
    const attempt = await signIn(NEW, "anything-at-all-1");
    assert.equal(attempt.status, 400, "no password means no password sign-in");
    const link = await fetch(`${API}/auth/v1/admin/generate_link`, {
      method: "POST",
      headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" },
      body: JSON.stringify({ type: "recovery", email: NEW }),
    });
    const { hashed_token } = (await link.json()) as { hashed_token: string };
    const verify = await fetch(`${API}/auth/v1/verify`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ type: "recovery", token_hash: hashed_token }) });
    const session = (await verify.json()) as { access_token: string };
    assert.ok(session.access_token, "the reset link signs the person in");
    const set = await fetch(`${API}/auth/v1/user`, { method: "PUT", headers: { apikey: ANON, Authorization: `Bearer ${session.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ password: "Migrated-Passw0rd!" }) });
    assert.equal(set.status, 200, "they choose a new password");
    const signed = await signIn(NEW, "Migrated-Passw0rd!");
    assert.equal(signed.status, 200);
    const rows = await fetch(`${API}/rest/v1/accounting_transactions?select=client_ref`, { headers: { apikey: ANON, Authorization: `Bearer ${signed.body.access_token}` } });
    const visible = ((await rows.json()) as { client_ref: string }[]).map((r) => r.client_ref).sort();
    assert.deepEqual(visible, ["firestore:n1", "firestore:n2"], "they see exactly their migrated records, through row-level security");
  });

  await t.test("Alice keeps her password and existing data", async () => {
    assert.equal((await signIn(ALICE, "Dummy-Passw0rd!")).status, 200);
    assert.equal(await count(`select count(*) n from public.accounting_transactions where business_id = $1`, [ALICE_BIZ]), aliceBefore + 1);
  });

  await t.test("a second plan and apply copy nothing twice", async () => {
    const again = await plan();
    const fsNew = again.users.find((u) => u.uid === "fs-new")!;
    assert.equal(fsNew.account.action, "reuse");
    assert.deepEqual(fsNew.transactions.map((x) => x.decision), ["skip_already_migrated", "skip_already_migrated", "needs_review_possible_duplicate", "skip_invalid"]);
    assert.equal(again.totals.transactionsToImport, 0);
    assert.equal(again.totals.journeysToImport, 0);
    const { results, created } = await applySupabasePlan(pool, admin, again, "test-batch-2");
    assert.deepEqual(results.filter((r) => r.status === "applied").map((r) => r.transactions + r.journeys), [0, 0]);
    assert.ok(!created.some((c) => c.kind === "transaction" || c.kind === "journey" || c.kind === "auth_user" || c.kind === "business"));
    // Only the batch-2 audit entries were created; remove them.
    await q(`delete from public.audit_log where id = any($1::uuid[])`, [created.filter((c) => c.kind === "audit").map((c) => c.id)]);
  });

  await t.test("rollback refuses a person who added data since, and leaves them untouched", async () => {
    const [acc] = await q(`select id from auth.users where email = $1`, [NEW]);
    const [biz] = await q(`select id from public.businesses where owner_id = $1`, [acc.id]);
    const [extra] = await q(
      `insert into public.accounting_transactions (business_id, kind, date, description, amount, category, created_by) values ($1, 'expense', '2026-07-01', 'Added after migration', 5, 'Other', $2) returning id`,
      [biz.id, acc.id],
    );
    const results = await rollbackSupabase(pool, admin, rb);
    const fsNew = results.find((r) => r.uid === "fs-new")!;
    assert.equal(fsNew.status, "kept");
    assert.match(fsNew.reason ?? "", /added after the migration/);
    assert.equal(await count(`select count(*) n from auth.users where email = $1`, [NEW]), 1, "account kept");
    assert.equal(results.find((r) => r.uid === "fs-alice")!.status, "rolled_back");
    assert.equal(await count(`select count(*) n from public.accounting_transactions where business_id = $1`, [ALICE_BIZ]), aliceBefore, "Alice's migrated record removed, her own data untouched");
    assert.equal(await count(`select count(*) n from auth.users where email = $1`, [ALICE]), 1, "Alice's existing account is never deleted");
    await q(`delete from public.accounting_transactions where id = $1`, [extra.id]);
    await q(`delete from public.audit_log where entity_id = $1`, [extra.id]);
  });

  await t.test("rollback then removes exactly what the run created", async () => {
    const results = await rollbackSupabase(pool, admin, { ...rb, created: rb.created.filter((c) => c.uid === "fs-new") });
    assert.deepEqual(results, [{ uid: "fs-new", status: "rolled_back" }]);
    assert.equal(await count(`select count(*) n from auth.users where email = $1`, [NEW]), 0, "account deleted");
    assert.equal(await count(`select count(*) n from public.profiles where email = $1`, [NEW]), 0);
    assert.equal(await count(`select count(*) n from public.beta_invites where email = $1`, [NEW]), 0, "invite removed");
    assert.equal(await count(`select count(*) n from public.businesses where name = 'Rider Two Deliveries'`), 0);
    assert.equal(await count(`select count(*) n from public.accounting_transactions where client_ref like 'firestore:%'`), 0);
    assert.equal(await count(`select count(*) n from public.mileage_logs where client_ref like 'firestore:%'`), 0);
    assert.equal(await count(`select count(*) n from public.audit_log where action = 'migration.firestore_import'`), 0);
    assert.equal(await count(`select count(*) n from public.business_members m left join public.businesses b on b.id = m.business_id where b.id is null`), 0, "no orphans");
    assert.equal(await count(`select count(*) n from public.audit_log where action = 'migration.firestore_rollback' and business_id = $1`, [ALICE_BIZ]), 1, "Alice's business records the undo once");
    assert.equal(await count(`select count(*) n from public.audit_log`), auditBefore + 2, "plus only the revoked-invite fixture's entry; no per-row noise");
  });

  // Remove the test's own fixture and the undo entry, leaving the seed as it was.
  await q(`delete from public.beta_invites where email = $1`, [REVOKED]);
  await q(`delete from public.audit_log where entity_id = $1 or action = 'migration.firestore_rollback'`, [fixture.id]);
  assert.equal(await count(`select count(*) n from public.audit_log`), auditBefore, "the audit log is back to how the test found it");
});

test("apply and rollback refuse any project but the one named", () => {
  const ref = "abcdefghijklmnopqrst";
  assert.equal(checkTarget(undefined, "http://127.0.0.1:54321", "postgresql://postgres@127.0.0.1:54322/postgres"), "local");
  assert.throws(() => checkTarget(undefined, `https://${ref}.supabase.co`, `postgresql://postgres@db.${ref}.supabase.co:5432/postgres`), /project-ref/);
  assert.equal(checkTarget(ref, `https://${ref}.supabase.co`, `postgresql://postgres@db.${ref}.supabase.co:5432/postgres`), ref);
  assert.equal(checkTarget(ref, `https://${ref}.supabase.co`, `postgresql://postgres.${ref}@aws-0-eu-west-2.pooler.supabase.com:6543/postgres`), ref);
  const other = "zzzzzzzzzzzzzzzzzzzz";
  assert.throws(() => checkTarget(ref, `https://${other}.supabase.co`, `postgresql://postgres@db.${ref}.supabase.co:5432/postgres`), /SUPABASE_URL is not project/);
  assert.throws(() => checkTarget(ref, `https://${ref}.supabase.co`, `postgresql://postgres@db.${other}.supabase.co:5432/postgres`), /SUPABASE_DB_URL is not project/);
  assert.throws(() => checkTarget(ref, "http://127.0.0.1:54321", `postgresql://postgres@db.${ref}.supabase.co:5432/postgres`), /SUPABASE_URL is not project/);
});

test.after(() => pool.end());
