/**
 * Tests the Firestore migration against a throwaway PostgreSQL database with
 * synthetic data only. Set MIGRATION_TEST_DATABASE_URL to a database whose name
 * contains "migtest"; the test refuses any other database.
 *   createdb -T lecova_dev lecova_migtest   (a copy of the dev schema and demo rows)
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import pg from "pg";
import { applyPlan, buildPlan, decodeValue, rollbackSql, taxYearFor, type Snapshot } from "../src/firestore-migration.ts";

const url = process.env.MIGRATION_TEST_DATABASE_URL ?? "postgresql://postgres@localhost:55432/lecova_migtest";
if (!/migtest/.test(new URL(url).pathname)) throw new Error("Refusing to run: the test database name must contain 'migtest'.");

const snapshot: Snapshot = {
  format: "lecova-firestore-snapshot/1",
  projectId: "synthetic",
  exportedAt: "2026-12-21T00:00:00Z",
  users: [
    {
      uid: "fs-user-ready",
      profile: { email: "Rider.One@lecova.test", businessName: "Rider One Deliveries" },
      transactions: [
        { id: "t1", date: "2025-05-01", kind: "income", description: "Weekly payout", category: "Sales", amountPence: 41250, allowable: false, source: "Bank", taxYear: "2025-26" },
        { id: "t2", date: "2025-05-02", kind: "expense", description: "Phone mount", category: "Equipment", amountPence: 1999, allowable: true, source: "", taxYear: "2024-25" },
        { id: "t3", date: "2025-05-02", kind: "expense", description: "phone mount", category: "Equipment", amountPence: 1999, allowable: true, source: "", taxYear: "2025-26" },
        { id: "t4", date: "2025-02-30", kind: "expense", description: "Bad date", category: "Other", amountPence: 100, allowable: true, source: "", taxYear: "2024-25" },
        { id: "t5", date: "2025-06-01", kind: "expense", description: "Negative", category: "Other", amountPence: -5, allowable: true, source: "", taxYear: "2025-26" },
      ],
      mileage: [
        { id: "m1", date: "2025-04-06", purpose: "Deliveries", miles: 42.5, amountPence: 1913, taxYear: "2025-26" },
        { id: "m2", date: "2025-04-07", purpose: "", miles: 3, amountPence: 135, taxYear: "2025-26" },
      ],
    },
    { uid: "fs-user-uninvited", profile: { email: "nobody@lecova.test", businessName: "Nope" }, transactions: [{ id: "u1", date: "2025-05-01", kind: "income", description: "x", category: "Sales", amountPence: 100, allowable: false, source: "", taxYear: "2025-26" }], mileage: [] },
    { uid: "fs-user-noemail", profile: null, transactions: [], mileage: [] },
  ],
};

test("helpers", () => {
  assert.equal(taxYearFor("2025-04-05"), "2024-25");
  assert.equal(taxYearFor("2025-04-06"), "2025-26");
  assert.deepEqual(decodeValue({ mapValue: { fields: { a: { integerValue: "12" }, b: { arrayValue: { values: [{ stringValue: "x" }, { booleanValue: true }] } } } } }), { a: 12, b: ["x", true] });
});

test("plan is read-only, apply is idempotent, rollback removes exactly what was created", async () => {
  const pool = new pg.Pool({ connectionString: url, max: 3 });
  try {
    await pool.query(`delete from beta_invites where email like '%@lecova.test'`);
    await pool.query(`insert into beta_invites (email) values ('rider.one@lecova.test')`);
    const counts = async () => (await pool.query(`select (select count(*) from profiles) p, (select count(*) from businesses) b, (select count(*) from accounting_transactions) t, (select count(*) from mileage_logs) m, (select count(*) from audit_log) a`)).rows[0];
    const before = await counts();

    const client = await pool.connect();
    await client.query("begin transaction read only");
    const plan = await buildPlan(client, snapshot, "sha", "migtest", { includeUninvited: false, importPossibleDuplicates: false });
    await client.query("rollback");
    client.release();
    assert.deepEqual(await counts(), before, "plan must not write");

    const ready = plan.users.find((u) => u.uid === "fs-user-ready")!;
    assert.equal(ready.status, "ready");
    assert.equal(ready.email, "rider.one@lecova.test");
    const d = Object.fromEntries(ready.transactions.map((t) => [t.firestoreId, t.decision]));
    assert.deepEqual(d, { t1: "import", t2: "import", t3: "needs_review_possible_duplicate", t4: "skip_invalid", t5: "skip_invalid" });
    assert.equal(ready.transactions.find((t) => t.firestoreId === "t2")!.row!.taxYear, "2025-26", "tax year is recomputed from the date");
    assert.deepEqual(ready.journeys.map((j) => j.decision), ["import", "skip_invalid"]);
    assert.equal(plan.users.find((u) => u.uid === "fs-user-uninvited")!.status, "blocked");
    assert.equal(plan.users.find((u) => u.uid === "fs-user-noemail")!.status, "blocked");
    assert.equal(plan.totals.transactionsToImport, 2);

    const first = await applyPlan(pool, plan, "mig-test-1");
    assert.deepEqual(first.results.map((r) => r.status), ["applied", "skipped", "skipped"]);
    const after = await counts();
    assert.equal(Number(after.t) - Number(before.t), 2);
    assert.equal(Number(after.m) - Number(before.m), 1);
    assert.equal(Number(after.b) - Number(before.b), 1);
    const tx = await pool.query(`select amount::text, tax_year, allowable from accounting_transactions where client_ref = 'fs:t2'`);
    assert.deepEqual(tx.rows[0], { amount: "19.99", tax_year: "2025-26", allowable: true });

    // Second run: the plan now reuses the profile and business and skips migrated rows.
    const c2 = await pool.connect();
    const plan2 = await buildPlan(c2, snapshot, "sha", "migtest", { includeUninvited: false, importPossibleDuplicates: false });
    c2.release();
    const r2 = plan2.users.find((u) => u.uid === "fs-user-ready")!;
    assert.equal(r2.business.action, "reuse");
    assert.equal(r2.transactions.find((t) => t.firestoreId === "t1")!.decision, "skip_already_migrated");
    const second = await applyPlan(pool, plan2, "mig-test-2");
    assert.equal(second.created.length, 0);
    assert.equal(Number((await counts()).t), Number(after.t));

    // Rollback both batches (second created nothing but an audit entry).
    await pool.query(rollbackSql("mig-test-2", second.created));
    await pool.query(rollbackSql("mig-test-1", first.created));
    assert.deepEqual(await counts(), before, "rollback restores the original row counts");
  } finally {
    await pool.query(`delete from beta_invites where email like '%@lecova.test'`).catch(() => {});
    await pool.end();
  }
});
