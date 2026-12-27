// Security checks for the Edge Functions against the LOCAL stack only (dummy users).
// Run: ANON=... SERVICE=... node supabase/tests/functions/security.mjs (keys from `supabase status -o json`).
// It changes dummy rows; run `supabase db reset` afterwards.
import { execSync } from "node:child_process";
const API = process.env.SUPABASE_API ?? "http://127.0.0.1:54321", ANON = process.env.ANON, SERVICE = process.env.SERVICE;
// Local by default. To run against a hosted project with dummy data only: SUPABASE_API, TEST_PASSWORD and
// SQL_CMD="python3 supabase/tests/tools/hosted-sql.py" (with HOSTED_PROJECT_REF set).
const PASSWORD = process.env.TEST_PASSWORD ?? "Dummy-Passw0rd!";
const SQL_CMD = process.env.SQL_CMD ?? "docker exec -i supabase_db_lecova-local psql -U postgres -Atq";
const A = "aaaaaaaa-0000-4000-8000-000000000001", B = "bbbbbbbb-0000-4000-8000-000000000002";
const sql = (q) => execSync(SQL_CMD, { input: q }).toString().trim();
async function token(email) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  return (await r.json()).access_token;
}
async function call(fn, path, { tok, method = "GET", biz, body, raw } = {}) {
  // cleanup-uploads is called by a scheduled job with only its Authorization header. Sending the
  // publishable key as well makes the hosted gateway refuse an sb_secret_ key as "conflicting".
  const h = fn === "cleanup-uploads" ? { "Content-Type": "application/json" } : { apikey: ANON, "Content-Type": "application/json" };
  if (tok !== undefined) h.Authorization = `Bearer ${tok}`;
  if (biz) h["X-Business-Id"] = biz;
  const r = await fetch(`${API}/functions/v1/${fn}${path}`, { method, headers: h, body: raw ?? (body ? JSON.stringify(body) : undefined) });
  let j; try { j = await r.json(); } catch { j = null; }
  return { status: r.status, j };
}
let pass = 0, fail = 0;
function check(name, cond, info) { if (cond) pass++; else fail++; console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  -> " + String(JSON.stringify(info)).slice(0, 400)}`); }

const alice = await token("alice.rider@lecova.test"), bob = await token("bob.trader@lecova.test");
let r;
r = await call("reports", "/dashboard", { biz: A }); check("reports: no token -> 401", r.status === 401, r);
r = await call("reports", "/dashboard", { tok: "not.a.jwt", biz: A }); check("reports: garbage token -> 401", r.status === 401, r);
r = await call("reports", "/dashboard", { tok: ANON, biz: A }); check("reports: anon key as token -> 401 (not a user)", r.status === 401, r);
r = await call("reports", "/dashboard", { tok: SERVICE, biz: A }); check("reports: service key as token -> 401 (not a user)", r.status === 401, r);
r = await call("reports", "/profit-and-loss?taxYear=2025-26", { tok: alice, biz: A }); check("reports: Alice, own business -> 200 (the seed's 2025-26 figures, whatever today's date)", r.status === 200 && r.j.totalIncome > 0, r);
r = await call("reports", "/dashboard", { tok: alice }); check("reports: Alice, no header -> her first business", r.status === 200 && r.j.income === (await call("reports", "/dashboard", { tok: alice, biz: A })).j.income, r);
r = await call("reports", "/dashboard", { tok: alice, biz: B }); check("reports: Alice asks for Bob's business -> 404", r.status === 404 && r.j.error === "not_found", r);
r = await call("reports", "/tax-summary?taxYear=2025-26", { tok: bob, biz: A }); check("reports: Bob asks for Alice's tax summary -> 404", r.status === 404, r);
r = await call("reports", "/assistant", { tok: bob, biz: A, method: "POST", body: { question: "How much profit?" } }); check("reports: Bob asks the assistant about Alice -> 404", r.status === 404, r);
r = await call("reports", "/dashboard", { tok: alice, biz: "not-a-uuid" }); check("reports: bad business id -> 400", r.status === 400 && r.j.error === "bad_business", r);
r = await call("reports", "/tax-summary?taxYear=2025", { tok: alice, biz: A }); check("reports: bad taxYear -> 400", r.status === 400, r);
r = await call("reports", "/profit-and-loss?from=2026-02-01&to=2026-01-01", { tok: alice, biz: A }); check("reports: to before from -> 400", r.status === 400, r);
r = await call("reports", "/profit-and-loss?from=01/02/2026", { tok: alice, biz: A }); check("reports: bad date -> 400", r.status === 400, r);
r = await call("reports", "/legacy/self-assessment/20x5-26", { tok: alice, biz: A }); check("reports: bad self-assessment year -> 400", r.status === 400, r);
r = await call("reports", "/dashboard", { tok: alice, biz: A, method: "POST", body: {} }); check("reports: wrong method -> 405", r.status === 405, r);
r = await call("reports", "/nope", { tok: alice, biz: A }); check("reports: unknown path -> 404", r.status === 404, r);
r = await call("reports", "/assistant", { tok: alice, biz: A, method: "POST", raw: "{oops" }); check("reports: assistant bad JSON -> 400", r.status === 400 && r.j.error === "bad_json", r);
r = await call("reports", "/assistant", { tok: alice, biz: A, method: "POST", body: { question: "x" } }); check("reports: assistant question too short -> 400", r.status === 400 && r.j.error === "validation_error", r);
r = await call("reports", "/assistant", { tok: alice, biz: A, method: "POST", raw: JSON.stringify({ question: "a".repeat(20000) }) }); check("reports: oversized body -> 413", r.status === 413, r);
r = await fetch(`${API}/functions/v1/reports/dashboard`, { method: "OPTIONS", headers: { Origin: "http://localhost:5173", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "authorization,x-business-id" } });
check("reports: CORS preflight allowed", r.ok && r.headers.get("access-control-allow-origin") && (r.headers.get("access-control-allow-headers") ?? "").toLowerCase().includes("x-business-id"), [r.status, [...r.headers]]);
{ const g = await fetch(`${API}/functions/v1/reports/dashboard`, { headers: { Authorization: `Bearer ${alice}`, apikey: ANON, "X-Business-Id": A, Origin: "http://localhost:5173" } });
  check("reports: response has CORS + private, no-store headers", g.headers.get("access-control-allow-origin") && g.headers.get("cache-control") === "private, no-store", [...g.headers]); }

// Viewer role can read
sql(`insert into public.beta_invites (email, note) values ('carol.viewer@lecova.test','dummy') on conflict do nothing;`);
const carolId = "33333333-3333-4333-8333-333333333333";
sql(`insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change_token_new,email_change,email_change_token_current,phone_change,phone_change_token,reauthentication_token)
 values ('00000000-0000-0000-0000-000000000000','${carolId}','authenticated','authenticated','carol.viewer@lecova.test',crypt('${PASSWORD}',extensions.gen_salt('bf')),now(),'{"provider":"email","providers":["email"]}','{"full_name":"Carol Viewer (dummy)"}',now(),now(),'','','','','','','','') on conflict do nothing;
 insert into public.business_members (business_id, profile_id, role) values ('${A}','${carolId}','viewer') on conflict do nothing;`);
const carol = await token("carol.viewer@lecova.test");
r = await call("reports", "/profit-and-loss?taxYear=2025-26", { tok: carol, biz: A }); check("reports: viewer of Alice's business can read it (the seed's 2025-26 figures, whatever today's date)", r.status === 200 && r.j.totalIncome > 0, r);
r = await call("reports", "/dashboard", { tok: carol, biz: B }); check("reports: viewer still cannot read Bob's", r.status === 404, r);

// Revoked invite: the same valid token stops working
sql(`update public.beta_invites set revoked = true where email = 'alice.rider@lecova.test';`);
r = await call("reports", "/dashboard", { tok: alice, biz: A }); check("reports: revoked invite -> 403 not_invited (token still valid)", r.status === 403 && r.j.error === "not_invited", r);
sql(`update public.beta_invites set revoked = false where email = 'alice.rider@lecova.test';`);
r = await call("reports", "/dashboard", { tok: alice, biz: A }); check("reports: invite restored -> 200", r.status === 200, r);

// Unconfirmed email
sql(`update auth.users set email_confirmed_at = null where id = '${carolId}';`);
r = await call("reports", "/dashboard", { tok: carol, biz: A }); check("reports: email unconfirmed -> 403", r.status === 403 && r.j.error === "email_not_confirmed", r);

// Deleted user: token signature still valid but the account is gone
sql(`update auth.users set email_confirmed_at = now() where id = '${carolId}';`);
r = await call("reports", "/dashboard", { tok: "x" + carol.slice(1), biz: A }); check("reports: tampered token -> 401", r.status === 401, r);

// ---- cleanup-uploads
const path = `${A}/cccccccc-0000-4000-8000-000000000001`;
const regPath = `${A}/cccccccc-0000-4000-8000-000000000002`;
for (const p of [path, regPath]) {
  const up = await fetch(`${API}/storage/v1/object/documents/${p}`, { method: "POST", headers: { Authorization: `Bearer ${alice}`, apikey: ANON, "Content-Type": "application/pdf" }, body: "%PDF-1.4 dummy" });
  check(`storage: Alice uploads ${p.slice(-1) === "1" ? "orphan" : "file to keep"}`, up.ok, await up.text());
}
// Since stage 6 a file is registered through the documents-intake function,
// which checks its contents first; calling register_document directly is refused.
const direct = await fetch(`${API}/rest/v1/rpc/register_document`, { method: "POST", headers: { Authorization: `Bearer ${alice}`, apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ p_business_id: A, p_input: { storageKey: regPath, sha256: "a".repeat(64), filename: "kept.pdf", kind: "receipt" } }) });
check("storage: registering without the server check is refused (409)", direct.status === 409, await direct.text());
r = await call("documents-intake", "", { tok: alice, method: "POST", body: { businessId: A, storageKey: regPath, filename: "kept.pdf", kind: "receipt" } });
check("storage: kept.pdf checked and registered as a document", r.status === 201, r);
sql(`update storage.objects set created_at = now() - interval '8 days' where bucket_id = 'documents' and name in ('${path}','${regPath}');`);

r = await call("cleanup-uploads", "", { method: "POST", body: { dryRun: true } }); check("cleanup: no token -> 401", r.status === 401, r);
r = await call("cleanup-uploads", "", { tok: ANON, method: "POST", body: { dryRun: true } }); check("cleanup: anon key -> 401", r.status === 401, r);
r = await call("cleanup-uploads", "", { tok: alice, method: "POST", body: { dryRun: true } }); check("cleanup: user token -> 401", r.status === 401, r);
r = await call("cleanup-uploads", "", { tok: SERVICE + "x", method: "POST", body: { dryRun: true } }); check("cleanup: wrong key -> 401", r.status === 401, r);
r = await call("cleanup-uploads", "", { tok: SERVICE, method: "GET" }); check("cleanup: GET -> 405", r.status === 405, r);
r = await call("cleanup-uploads", "", { tok: SERVICE, method: "POST", body: { olderThanDays: 0 } }); check("cleanup: under 1 day refused -> 400", r.status === 400, r);
r = await call("cleanup-uploads", "", { tok: SERVICE, method: "POST", body: { limit: 5000 } }); check("cleanup: limit over 1000 refused -> 400", r.status === 400, r);
r = await call("cleanup-uploads", "", { tok: SERVICE, method: "POST", body: { olderThanDays: 30, dryRun: true } }); check("cleanup: 30 days -> 8-day-old orphan not found", r.status === 200 && r.j.found === 0, r);
r = await call("cleanup-uploads", "", { tok: SERVICE, method: "POST", body: { dryRun: true } }); check("cleanup: dry run finds exactly the 1 orphan, removes nothing", r.status === 200 && r.j.found === 1 && r.j.removed === 0, r);
check("cleanup: dry run left both files", sql(`select count(*) from storage.objects where name in ('${path}','${regPath}')`) === "2");
r = await call("cleanup-uploads", "", { tok: SERVICE, method: "POST", body: {} }); check("cleanup: real run removes 1", r.status === 200 && r.j.removed === 1, r);
check("cleanup: orphan gone, registered file kept", sql(`select string_agg(name, ',') from storage.objects where name in ('${path}','${regPath}')`) === regPath);
r = await call("cleanup-uploads", "", { tok: SERVICE, method: "POST", body: {} }); check("cleanup: second run finds nothing", r.status === 200 && r.j.found === 0, r);
console.log(`\n${pass} passed, ${fail} failed`);
