/**
 * The count-only inventory, with a fake Firestore: checks it sends COUNT
 * aggregation queries only (no document reads, no writes) and reads the answer.
 * Run: node --import tsx --test test/firestore-counts.test.ts
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { countCollection, firestoreCounts } from "../src/firestore-counts.ts";

const fakeCounts: Record<string, number> = { users: 3, transactions: 41, mileage: 7 };
const calls: { url: string; method: string; body: { structuredAggregationQuery: { structuredQuery: { from: { collectionId: string; allDescendants: boolean }[] }; aggregations: unknown[] } } }[] = [];

const fakeFetch = (async (url: string, init: RequestInit) => {
  const body = JSON.parse(String(init.body));
  calls.push({ url, method: String(init.method), body });
  const id = body.structuredAggregationQuery.structuredQuery.from[0].collectionId as string;
  if (id === "forbidden") return new Response("{}", { status: 403 });
  return new Response(JSON.stringify([{ result: { aggregateFields: { n: { integerValue: String(fakeCounts[id]) } } }, readTime: "2026-12-21T00:00:00Z" }]), { status: 200 });
}) as unknown as typeof fetch;

test("counts profiles, transactions and journeys with COUNT queries only", async () => {
  const c = await firestoreCounts("demo-project", "token", fakeFetch);
  assert.deepEqual([c.profiles, c.transactions, c.mileage], [3, 41, 7]);
  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.equal(call.method, "POST");
    assert.match(call.url, /\/projects\/demo-project\/databases\/\(default\)\/documents:runAggregationQuery$/, "only the aggregation endpoint is used");
    assert.deepEqual(call.body.structuredAggregationQuery.aggregations, [{ alias: "n", count: {} }]);
  }
  const from = Object.fromEntries(calls.map((c) => [c.body.structuredAggregationQuery.structuredQuery.from[0].collectionId, c.body.structuredAggregationQuery.structuredQuery.from[0].allDescendants]));
  assert.deepEqual(from, { users: false, transactions: true, mileage: true }, "subcollections are counted across all users");
});

test("a missing role gives a clear message", async () => {
  await assert.rejects(countCollection("demo-project", "token", "forbidden", false, fakeFetch), /Cloud Datastore Viewer/);
});
