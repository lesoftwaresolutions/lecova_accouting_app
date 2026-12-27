// HTTP checks for the "documents-intake" Edge Function, against the LOCAL stack
// only (dummy users and generated dummy files). Run from the repository root:
//   ANON=... SERVICE=... artifacts/api-server/node_modules/.bin/tsx supabase/tests/functions/intake.mts
// (keys from `supabase status -o json`). Run `supabase db reset` afterwards.
import { execSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { createRequire } from "node:module";

const need = createRequire(new URL("../../../artifacts/api-server/package.json", import.meta.url));
const { createCanvas } = need("@napi-rs/canvas");
const PDFDocument = need("pdfkit");
const ExcelJS = need("exceljs");

const API = process.env.SUPABASE_API ?? "http://127.0.0.1:54321";
// Local by default. To run against a hosted project with dummy data only: SUPABASE_API, TEST_PASSWORD and
// SQL_CMD="python3 supabase/tests/tools/hosted-sql.py" (with HOSTED_PROJECT_REF set).
const PASSWORD = process.env.TEST_PASSWORD ?? "Dummy-Passw0rd!";
const SQL_CMD = process.env.SQL_CMD ?? "docker exec -i supabase_db_lecova-local psql -U postgres -Atq";
const ANON = process.env.ANON!;
const A = "aaaaaaaa-0000-4000-8000-000000000001", B = "bbbbbbbb-0000-4000-8000-000000000002";
if (!ANON) throw new Error("Set ANON");
const sql = (q: string) => execSync(SQL_CMD, { input: q }).toString().trim();

let pass = 0, fail = 0;
function check(name: string, cond: unknown, info?: unknown) {
  if (cond) pass++; else fail++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  -> " + String(JSON.stringify(info)).slice(0, 400)}`);
}
async function token(email: string) {
  const r = await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PASSWORD }) });
  return (await r.json()).access_token as string;
}
async function upload(tok: string, key: string, body: Buffer, declared: string) {
  const r = await fetch(`${API}/storage/v1/object/documents/${key}`, { method: "POST", headers: { Authorization: `Bearer ${tok}`, apikey: ANON, "Content-Type": declared }, body });
  return r.status;
}
async function intake(tok: string | undefined, payload: unknown, method = "POST") {
  const h: Record<string, string> = { apikey: ANON, "Content-Type": "application/json" };
  if (tok) h.Authorization = `Bearer ${tok}`;
  const r = await fetch(`${API}/functions/v1/documents-intake`, { method, headers: h, body: method === "POST" ? (typeof payload === "string" ? payload : JSON.stringify(payload)) : undefined });
  let j: any = null;
  try { j = await r.json(); } catch { /* empty */ }
  return { status: r.status, j };
}
const exists = (key: string) => sql(`select count(*) from storage.objects where bucket_id='documents' and name='${key}'`) === "1";
const key = (biz = A) => `${biz}/${randomUUID()}`;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

// ---- dummy files
const png = (() => { const c = createCanvas(300, 120); const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, 300, 120); g.fillStyle = "#000"; g.font = "20px sans-serif"; g.fillText("DUMMY RECEIPT 4.20", 10, 60); return c.toBuffer("image/png") as Buffer; })();
const pdf = await new Promise<Buffer>((res) => { const d = new PDFDocument(); const ch: Buffer[] = []; d.on("data", (c: Buffer) => ch.push(c)); d.on("end", () => res(Buffer.concat(ch))); d.text("Dummy statement"); d.end(); });
const xlsx = await (async () => { const wb = new ExcelJS.Workbook(); wb.addWorksheet("S").addRows([["Date", "Description", "Amount"], ["01/04/2025", "Dummy", -4.5]]); return Buffer.from(await wb.xlsx.writeBuffer()); })();
const csv = Buffer.from("Date,Description,Amount\n01/04/2025,Dummy coffee,-4.50\n");
const html = Buffer.from("<!doctype html><html><body><script>alert('x')</script></body></html>");
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const exe = Buffer.concat([Buffer.from("MZ"), Buffer.alloc(512, 0x90)]);

// Carol: a viewer of Alice's business (can read its files, cannot upload).
sql(`insert into public.beta_invites (email, note) values ('carol.viewer@lecova.test','dummy') on conflict do nothing;
insert into auth.users (instance_id,id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at,confirmation_token,recovery_token,email_change_token_new,email_change,email_change_token_current,phone_change,phone_change_token,reauthentication_token)
 values ('00000000-0000-0000-0000-000000000000','33333333-3333-4333-8333-333333333333','authenticated','authenticated','carol.viewer@lecova.test',crypt('${PASSWORD}',extensions.gen_salt('bf')),now(),'{"provider":"email","providers":["email"]}','{"full_name":"Carol Viewer (dummy)"}',now(),now(),'','','','','','','','') on conflict do nothing;
insert into public.business_members (business_id, profile_id, role) values ('${A}','33333333-3333-4333-8333-333333333333','viewer') on conflict do nothing;`);
const alice = await token("alice.rider@lecova.test"), bob = await token("bob.trader@lecova.test"), carol = await token("carol.viewer@lecova.test");
let r;

// ---- callers and input
r = await intake(undefined, {}); check("no token -> 401", r.status === 401, r);
r = await intake(ANON, {}); check("anon key -> 401", r.status === 401, r);
r = await intake(alice, {}, "GET"); check("GET -> 405", r.status === 405, r);
r = await intake(alice, "{oops"); check("bad JSON -> 400", r.status === 400, r);
// A path-traversal key is refused: by the function locally (400), or before it is reached by the hosted platform's firewall (403).
r = await intake(alice, { businessId: A, storageKey: "../../etc/passwd", kind: "receipt" }); check("path-traversal storage key refused (400, or 403 from the hosted firewall)", r.status === 400 || (API !== "http://127.0.0.1:54321" && r.status === 403), r);
r = await intake(alice, { businessId: A, storageKey: "not-a-valid-key", kind: "receipt" }); check("bad storage key -> 400", r.status === 400, r);
r = await intake(alice, { businessId: A, storageKey: key(), kind: "selfie" }); check("unknown kind -> 400", r.status === 400, r);
r = await intake(alice, { businessId: A, storageKey: key(), kind: "receipt" }); check("file never uploaded -> 404", r.status === 404, r);

// ---- good files
const k1 = key();
check("Alice uploads a PNG photo", (await upload(alice, k1, png, "image/png")) === 200);
r = await intake(alice, { businessId: A, storageKey: k1, filename: "receipt.png", kind: "receipt" });
check("PNG receipt accepted -> 201", r.status === 201 && r.j.duplicate === false && r.j.document.mime_type === "image/png", r);
check("fingerprint worked out by the server matches the file", r.j?.document?.sha256 === sha(png), r.j?.document?.sha256);
check("document starts as 'uploaded', ready for on-device reading", r.j?.document?.status === "uploaded", r.j?.document?.status);
r = await intake(alice, { businessId: A, storageKey: k1, filename: "receipt.png", kind: "receipt" }); check("same upload twice -> 409", r.status === 409, r);

const k2 = key();
await upload(alice, k2, png, "image/png");
r = await intake(alice, { businessId: A, storageKey: k2, filename: "again.png", kind: "receipt" });
check("same photo again -> existing document returned", r.status === 200 && r.j.duplicate === true && r.j.document.storage_key === k1, r);
check("...and the redundant copy is deleted", !exists(k2) && exists(k1));

const k3 = key();
await upload(alice, k3, pdf, "image/jpeg");
r = await intake(alice, { businessId: A, storageKey: k3, filename: "scan.jpg", kind: "purchase_invoice" });
check("a PDF the app called a JPEG -> accepted as what it really is", r.status === 201 && r.j.document.mime_type === "application/pdf", r);

const k4 = key();
await upload(alice, k4, csv, "text/csv");
r = await intake(alice, { businessId: A, storageKey: k4, filename: "statement.csv", kind: "bank_statement" });
check("CSV bank statement accepted", r.status === 201 && r.j.document.mime_type === "text/csv", r);
const k5 = key();
await upload(alice, k5, xlsx, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
r = await intake(alice, { businessId: A, storageKey: k5, filename: "statement.xlsx", kind: "bank_statement" });
check("Excel bank statement accepted", r.status === 201 && r.j.detected.category === "xlsx", r);

// ---- disguised and wrong files are refused AND deleted
for (const [label, bytes, declared, name, kind] of [
  ["HTML page disguised as a JPEG receipt", html, "image/jpeg", "receipt.jpg", "receipt"],
  ["SVG with a script disguised as a PNG", svg, "image/png", "receipt.png", "receipt"],
  ["program disguised as a PDF", exe, "application/pdf", "invoice.pdf", "purchase_invoice"],
  ["CSV sent as a receipt", csv, "text/csv", "receipt.csv", "receipt"],
  ["photo sent as a bank statement", png, "image/png", "statement.png", "bank_statement"],
  ["HTML disguised as a CSV statement", Buffer.from("Date,Amount\n<script>alert(1)</script>\n"), "text/csv", "statement.csv", "bank_statement"],
] as [string, Buffer, string, string, string][]) {
  const k = key();
  const up = await upload(alice, k, bytes, declared);
  r = await intake(alice, { businessId: A, storageKey: k, filename: name, kind });
  check(`${label} -> 415`, up === 200 && r.status === 415 && r.j.error === "unsupported_file", { up, r });
  check(`...the file is deleted and no document is created`, !exists(k) && sql(`select count(*) from public.documents where storage_key='${k}'`) === "0");
}

// ---- other people
const k6 = key();
await upload(alice, k6, pdf.subarray(0), "application/pdf");
r = await intake(bob, { businessId: A, storageKey: k6, kind: "receipt" }); check("Bob cannot check Alice's upload -> 404", r.status === 404, r);
r = await intake(bob, { businessId: B, storageKey: k6, kind: "receipt" }); check("Bob cannot claim it for his business -> 400", r.status === 400, r);
r = await intake(carol, { businessId: A, storageKey: k6, kind: "receipt" }); check("a viewer who did not upload it -> 403", r.status === 403 && r.j.error === "not_uploader", r);
check("...and someone else's refused attempt never deletes the file", exists(k6));

// ---- the database cannot be bypassed
const k7 = key();
await upload(alice, k7, png, "image/png");
const rest = (path: string, tok: string, body: unknown) => fetch(`${API}/rest/v1/rpc/${path}`, { method: "POST", headers: { Authorization: `Bearer ${tok}`, apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify(body) });
let x = await rest("register_document", alice, { p_business_id: A, p_input: { storageKey: k7, kind: "receipt", sha256: "a".repeat(64) } });
check("calling register_document directly, skipping the check -> 409 not_checked", x.status === 409 && (await x.json()).hint === "not_checked");
x = await rest("record_upload_check", alice, { p_storage_key: k7, p_uploaded_by: "11111111-1111-4111-8111-111111111111", p_sha256: "a".repeat(64), p_mime_type: "image/png", p_category: "image", p_size_bytes: 1 });
check("a user cannot record a check themselves", x.status === 401 || x.status === 403 || x.status === 404, x.status);
const docId = sql(`select id from public.documents where storage_key='${k1}'`);
x = await rest("save_document_extraction", alice, { p_document_id: docId, p_extraction: { method: "ocr", confidence: 0.8, gross: 4.2, date: "2025-08-01", warnings: [] } });
check("Alice saves the on-device reading", x.status === 200 && (await x.json()).status === "needs_review");
x = await rest("save_document_extraction", bob, { p_document_id: docId, p_extraction: { method: "ocr", warnings: [] } });
check("Bob cannot save a reading on Alice's document", x.status === 404, x.status);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
