/**
 * Count-only Firestore inventory for LECOVA (stage 9). Returns three numbers and
 * nothing else: how many users/{uid} profile documents exist, and how many
 * transactions and mileage documents exist across all users. It uses Firestore
 * COUNT aggregation queries, so no document (no email, no amount, no
 * description) is ever downloaded, and nothing is written.
 *
 * Needs FIREBASE_PROJECT_ID and FIRESTORE_ACCESS_TOKEN: a short-lived token for an
 * account with the read-only "Cloud Datastore Viewer" role (roles/datastore.viewer),
 * e.g. `gcloud auth print-access-token`. Firebase Auth accounts are not visible to
 * this role; read that number in the Firebase console (Authentication -> Users).
 *
 * Run: pnpm --filter @workspace/scripts firestore:counts
 */
import { resolve } from "node:path";

export interface FirestoreCounts {
  projectId: string;
  profiles: number;
  transactions: number;
  mileage: number;
  countedAt: string;
}

type Fetch = typeof fetch;

/** One COUNT aggregation. allDescendants=true counts that subcollection under every user. */
export async function countCollection(projectId: string, token: string, collectionId: string, allDescendants: boolean, doFetch: Fetch = fetch): Promise<number> {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents:runAggregationQuery`;
  const res = await doFetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      structuredAggregationQuery: {
        structuredQuery: { from: [{ collectionId, allDescendants }] },
        aggregations: [{ alias: "n", count: {} }],
      },
    }),
  });
  if (!res.ok) {
    const hint = res.status === 403 ? " The account needs the read-only Cloud Datastore Viewer role on this project." : "";
    throw new Error(`Firestore count for "${collectionId}" failed with HTTP ${res.status}.${hint}`);
  }
  const body = (await res.json()) as { result?: { aggregateFields?: { n?: { integerValue?: string } } } }[];
  const value = body.find((r) => r.result)?.result?.aggregateFields?.n?.integerValue;
  if (value === undefined || !/^\d+$/.test(value)) throw new Error(`Unexpected Firestore count response for "${collectionId}".`);
  return Number(value);
}

export async function firestoreCounts(projectId: string, token: string, doFetch: Fetch = fetch): Promise<FirestoreCounts> {
  const [profiles, transactions, mileage] = await Promise.all([
    countCollection(projectId, token, "users", false, doFetch),
    countCollection(projectId, token, "transactions", true, doFetch),
    countCollection(projectId, token, "mileage", true, doFetch),
  ]);
  return { projectId, profiles, transactions, mileage, countedAt: new Date().toISOString() };
}

async function main() {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const token = process.env.FIRESTORE_ACCESS_TOKEN;
  if (!projectId || !token) throw new Error("Set FIREBASE_PROJECT_ID and FIRESTORE_ACCESS_TOKEN (read-only access is enough).");
  const c = await firestoreCounts(projectId, token);
  console.log(`Firestore project ${c.projectId}, counted ${c.countedAt} (counts only, no records read):`);
  console.log(`  profile documents (users/{uid}): ${c.profiles}`);
  console.log(`  transactions (all users):       ${c.transactions}`);
  console.log(`  mileage journeys (all users):   ${c.mileage}`);
  console.log("Firebase Auth accounts are not counted here: see Firebase console -> Authentication -> Users.");
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]).endsWith("firestore-counts.ts");
if (invokedDirectly) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
