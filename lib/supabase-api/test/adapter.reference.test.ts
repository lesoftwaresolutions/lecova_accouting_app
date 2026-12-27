/**
 * The Supabase adapter (lib/supabase-api: the web and phone apps' data layer)
 * against the answers the old API server gave for the same requests.
 *
 * Until stage 11 this test sent every request to both the API server (Express +
 * Replit PostgreSQL) and the adapter on the LOCAL Supabase stack and compared
 * them (129/129 matched). Before the API server was removed, its answers were
 * recorded in express-reference.json (ids, timestamps and emails normalised;
 * files by content). This test now replays the same steps against the adapter
 * and compares with that record. Values that depend on today's date are
 * normalised on both sides (see dated()).
 *
 * Run: pnpm --filter @workspace/supabase-api run test:reference
 * Needs: local Supabase running with the functions served, the dummy OCR
 *   documents (PARITY_FIXTURES, made by lib/ocr-engine/test/fixtures.mts), and
 *   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (local values only).
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import ExcelJS from "exceljs";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSupabaseApi, SupabaseApiError } from "../src/index";
import { analyseReceipt, analyseStatement } from "../../ocr-engine/src/engine";

const URL_ = process.env.SUPABASE_URL ?? "http://127.0.0.1:54321";
const ANON = process.env.SUPABASE_ANON_KEY ?? "";
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(URL_)) throw new Error("Reference tests only run against a LOCAL Supabase stack.");
const FIXTURES = process.env.PARITY_FIXTURES ?? "";
const REFERENCE = JSON.parse(readFileSync(new URL("express-reference.json", import.meta.url), "utf8")) as {
  capturedOn: string;
  steps: { name: string; status: number; body?: unknown; file?: { name: string; type: string; kind: string; pages?: number; text: unknown } }[];
};

type Res = { status: number; body: unknown; file?: { name: string | null; type: string; bytes: Buffer } };
type Step = {
  name: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  path: string;
  body?: unknown;
  form?: { file?: { path?: string; bytes?: Buffer; generated?: string; name: string; type: string }; fields?: Record<string, string> };
  file?: boolean;
  /** Send the adapter the upload as a phone does (plain fields and bytes, no FormData/Blob). */
  phone?: boolean;
  /** Extra check on the adapter's answer (so a wrong recorded answer cannot pass). */
  check?: (body: any) => boolean;
  save?: string | ((body: any) => Record<string, string>);
};

// ---------------------------------------------------------------- normalising
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;
function normaliser() {
  const ids = new Map<string, string>();
  const id = (v: string) => {
    if (!ids.has(v)) ids.set(v, `<id${ids.size + 1}>`);
    return ids.get(v)!;
  };
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      if (UUID.test(v)) return id(v.toLowerCase());
      if (TS.test(v)) return "<ts>";
      if (/@lecova\.test$/.test(v)) return "<email>";
      return v.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, (m) => id(m.toLowerCase()));
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v).sort()) out[k] = walk((v as Record<string, unknown>)[k]);
      return out;
    }
    return v;
  };
  return walk;
}

/**
 * Dates that move with the day the test runs: today and the default payment
 * terms (today + 14) become placeholders, and the dashboards' current-period
 * fields are dropped. `day` is the run date (or the recording date for the
 * reference side). The dummy user's display name (from its random email) is
 * masked too.
 */
const PERIOD_KEYS = ["periodStart", "periodEnd", "filingDeadline", "deadlineDays", "taxYear"];
function dated(day: string, step: string) {
  const plus = (n: number) => new Date(Date.parse(day + "T12:00:00Z") + n * 86_400_000).toISOString().slice(0, 10);
  const marks = new Map([[day, "<today>"], [plus(14), "<today+14>"]]);
  const walk = (v: unknown, top: boolean): unknown => {
    // The dummy user's name comes from its email, which is new on every run.
    if (typeof v === "string") return marks.get(v) ?? (/^parity-[0-9a-f]{8}$/.test(v) ? "<email-name>" : v);
    if (Array.isArray(v)) return v.map((x) => walk(x, false));
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) if (!(top && step.startsWith("reports: ") && step.endsWith("dashboard") && PERIOD_KEYS.includes(k))) out[k] = walk(x, false);
      return out;
    }
    return v;
  };
  return (v: unknown) => walk(v, true);
}

function diff(a: unknown, b: unknown, at = "$", out: string[] = []): string[] {
  if (out.length > 12) return out;
  if (JSON.stringify(a) === JSON.stringify(b)) return out;
  if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    if (Array.isArray(a) && a.length !== (b as unknown[]).length) out.push(`${at}: length ${a.length} vs ${(b as unknown[]).length}`);
    for (const k of keys) diff((a as never)[k], (b as never)[k], `${at}.${k}`, out);
    return out;
  }
  out.push(`${at}: ${JSON.stringify(a)?.slice(0, 120)} vs ${JSON.stringify(b)?.slice(0, 120)}`);
  return out;
}

// ---------------------------------------------------------------- file contents
const csvText = (b: Buffer) => b.toString("utf8");
async function xlsxText(b: Buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(b as never);
  return wb.worksheets.map((ws) => {
    const rows: string[] = [ws.name];
    ws.eachRow((row) => rows.push(JSON.stringify(row.values)));
    ws.columns.forEach((c, i) => rows.push(`col${i}:${c.numFmt ?? ""}:${c.width ?? ""}`));
    return rows.join("\n");
  }).join("\n---\n");
}
function pdfText(b: Buffer) {
  const dir = mkdtempSync(path.join(tmpdir(), "parity-pdf-"));
  writeFileSync(path.join(dir, "f.pdf"), b);
  return execFileSync("pdftotext", ["-layout", path.join(dir, "f.pdf"), "-"]).toString();
}
async function fileContent(f: NonNullable<Res["file"]>) {
  if (f.type.includes("pdf")) return { kind: "pdf", text: pdfText(f.bytes), pages: (f.bytes.toString("latin1").match(/\/Type \/Page\b/g) ?? []).length };
  if (f.type.includes("spreadsheet")) return { kind: "xlsx", text: await xlsxText(f.bytes) };
  return { kind: "csv", text: csvText(f.bytes) };
}

// ---------------------------------------------------------------- the two sides
const email = `parity-${randomUUID().slice(0, 8)}@lecova.test`;
const password = `Parity-${randomUUID()}`;
let sbBusiness: string | null = null;
let adapter: ReturnType<typeof createSupabaseApi>;

const reader = {
  readReceipt: (bytes: Uint8Array, filename: string, kind: string) => analyseReceipt(bytes, filename, kind),
  readStatement: (bytes: Uint8Array, filename: string) => analyseStatement(bytes, filename) as never,
};

/** Files made at the start of the run (dummy content). */
const generated: Record<string, Buffer> = {};
async function textPdf(lines: string[]): Promise<Buffer> {
  const PDFDocument = (await import("pdfkit")).default;
  return new Promise((resolve) => {
    const doc = new PDFDocument({ size: "A6", margin: 20, info: { CreationDate: new Date("2025-05-12T10:00:00Z") } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.font("Helvetica").fontSize(10);
    for (const l of lines) doc.text(l);
    doc.end();
  });
}

function fileBytes(f: NonNullable<NonNullable<Step["form"]>["file"]>) {
  if (f.generated) return generated[f.generated];
  return f.bytes ?? readFileSync(path.join(FIXTURES, f.path!));
}

async function viaAdapter(s: Step, p: string): Promise<Res> {
  try {
    if (s.file) {
      const f = await adapter.file(p);
      return { status: 200, body: null, file: { name: f.filename ?? null, type: f.blob.type, bytes: Buffer.from(await f.blob.arrayBuffer()) } };
    }
    if (s.form && s.phone) {
      const f = s.form.file;
      const bytes = f ? new Uint8Array(fileBytes(f)) : null;
      const out = await adapter.call(p, {
        method: s.method,
        upload: { fields: s.form.fields, file: f && bytes ? { name: f.name, size: bytes.length, bytes: async () => bytes } : undefined },
      });
      return { status: out.status, body: out.body };
    }
    let form: FormData | undefined;
    if (s.form) {
      form = new FormData();
      for (const [k, v] of Object.entries(s.form.fields ?? {})) form.append(k, v);
      if (s.form.file) form.append("file", new File([fileBytes(s.form.file)], s.form.file.name, { type: s.form.file.type }));
    }
    const out = await adapter.call(p, { method: s.method, body: s.body, form });
    return { status: out.status, body: out.status === 204 ? null : out.body };
  } catch (e) {
    if (e instanceof SupabaseApiError) return { status: e.status, body: { error: e.code, message: e.message, ...(e.details === undefined ? {} : { details: e.details }) } };
    throw e;
  }
}

// ---------------------------------------------------------------- the steps
const TY = "2025-26";
const csv = (rows: string[][]) => Buffer.from(rows.map((r) => r.join(",")).join("\n"));
const statementCsv = csv([
  ["Date", "Description", "Money In", "Money Out", "Balance"],
  ["01/05/2025", "Opening", "", "", "500.00"],
  ["02/05/2025", "UBER EATS PAYOUT", "312.40", "", "812.40"],
  ["05/05/2025", "SHELL FUEL", "", "45.10", "767.30"],
  ["09/05/2025", "VODAFONE", "", "22.00", "745.30"],
  ["14/05/2025", "DELIVEROO PAYOUT", "198.75", "", "944.05"],
]);

const steps: Step[] = [
  { name: "me before onboarding", method: "GET", path: "/me" },
  { name: "business: invalid", method: "POST", path: "/businesses", body: { name: "", type: "nope" } },
  { name: "business: create", method: "POST", path: "/businesses", body: { name: "Parity Deliveries (dummy)", type: "sole_trader", activities: ["food_delivery"], vatRegistered: false }, save: "biz" },
  { name: "me", method: "GET", path: "/me" },
  { name: "business: update", method: "PATCH", path: "/businesses/current", body: { invoicePrefix: "PAR", defaultPaymentTermsDays: 14 } },
  { name: "contacts: create", method: "POST", path: "/contacts", body: { name: "Dummy Supplier Ltd", kind: "supplier", email: "supplier@example.com" }, save: "c1" },
  { name: "contacts: create customer", method: "POST", path: "/contacts", body: { name: "Dummy Customer Ltd", kind: "customer" }, save: "c2" },
  { name: "contacts: update", method: "PATCH", path: "/contacts/{c1}", body: { phone: "01234 567890" } },
  { name: "contacts: list", method: "GET", path: "/contacts" },
  { name: "contacts: unknown", method: "PATCH", path: `/contacts/${randomUUID()}`, body: { phone: "1" } },
  { name: "vehicles: create", method: "POST", path: "/vehicles", body: { name: "Dummy scooter", type: "motorcycle", businessUsePercent: 80 }, save: "v1" },
  { name: "vehicles: create car", method: "POST", path: "/vehicles", body: { name: "Dummy car", type: "car", businessUsePercent: 60, claimMethod: "simplified" }, save: "v2" },
  { name: "vehicles: list", method: "GET", path: "/vehicles" },
  { name: "vehicles: update", method: "PATCH", path: "/vehicles/{v1}", body: { registration: "AB12 CDE" } },
  { name: "tx: income", method: "POST", path: "/transactions", body: { kind: "income", date: "2025-05-03", description: "Uber Eats weekly payout", category: "Platform payouts", amount: 312.4 }, save: "t1" },
  { name: "tx: expense with VAT", method: "POST", path: "/transactions", body: { kind: "expense", date: "2025-05-06", description: "Fuel", category: "Fuel", amount: 45.1, vatAmount: 7.52, contactId: "{c1}", vehicleId: "{v1}", businessUsePercent: 80 }, save: "t2" },
  { name: "tx: phone", method: "POST", path: "/transactions", body: { kind: "expense", date: "2025-05-09", description: "Phone bill", category: "Phone and internet", amount: 22, businessUsePercent: 50 }, save: "t3" },
  { name: "tx: not allowable", method: "POST", path: "/transactions", body: { kind: "expense", date: "2025-05-10", description: "Parking fine", category: "Fines and penalties", amount: 70 }, save: "t4" },
  { name: "tx: invalid", method: "POST", path: "/transactions", body: { kind: "expense", date: "2025-13-40", description: "", amount: -1 } },
  { name: "tx: possible duplicate", method: "POST", path: "/transactions", body: { kind: "expense", date: "2025-05-06", description: "Fuel", category: "Fuel", amount: 45.1 } },
  { name: "tx: list", method: "GET", path: `/transactions?taxYear=${TY}&limit=2000` },
  { name: "tx: search", method: "GET", path: `/transactions?taxYear=${TY}&q=fuel` },
  { name: "tx: kind filter", method: "GET", path: `/transactions?taxYear=${TY}&kind=income` },
  { name: "tx: get", method: "GET", path: "/transactions/{t2}" },
  { name: "tx: update", method: "PATCH", path: "/transactions/{t3}", body: { amount: 24.5, notes: "Corrected amount" } },
  { name: "tx: delete", method: "DELETE", path: "/transactions/{t4}" },
  { name: "tx: get deleted", method: "GET", path: "/transactions/{t4}" },
  { name: "tx: unknown", method: "GET", path: `/transactions/${randomUUID()}` },
  { name: "tx: bad id", method: "GET", path: "/transactions/not-an-id" },
  { name: "journeys: create", method: "POST", path: "/journeys", body: { date: "2025-05-04", purpose: "Evening deliveries", miles: 34.5, vehicleId: "{v2}", isBusiness: true }, save: "j1" },
  { name: "journeys: odometer", method: "POST", path: "/journeys", body: { date: "2025-05-07", purpose: "Lunch deliveries", odometerStart: 10200, odometerEnd: 10251.2, vehicleId: "{v2}", isBusiness: true }, save: "j2" },
  { name: "journeys: private", method: "POST", path: "/journeys", body: { date: "2025-05-08", purpose: "Shopping", miles: 6, vehicleId: "{v2}", isBusiness: false }, save: "j3" },
  { name: "journeys: offline retry", method: "POST", path: "/journeys", body: { date: "2025-05-11", purpose: "Retry", miles: 3, vehicleId: "{v1}", isBusiness: true, clientRef: "phone-ref-1" } },
  { name: "journeys: offline retry again", method: "POST", path: "/journeys", body: { date: "2025-05-11", purpose: "Retry", miles: 3, vehicleId: "{v1}", isBusiness: true, clientRef: "phone-ref-1" } },
  { name: "journeys: too long", method: "POST", path: "/journeys", body: { date: "2025-05-08", purpose: "x", miles: 6000, isBusiness: true } },
  { name: "journeys: list", method: "GET", path: `/journeys?taxYear=${TY}` },
  { name: "journeys: delete", method: "DELETE", path: "/journeys/{j3}" },
  { name: "mileage summary", method: "GET", path: `/mileage/summary?taxYear=${TY}` },
  { name: "legacy mileage create", method: "POST", path: "/mileage", body: { date: "2025-05-12", purpose: "Old app journey", miles: 12, taxYear: TY } },
  { name: "legacy mileage create invalid", method: "POST", path: "/mileage", body: { date: "2025-05-12", purpose: "", miles: 12, taxYear: TY } },
  { name: "legacy mileage list", method: "GET", path: `/mileage?taxYear=${TY}` },
  { name: "invoice: create", method: "POST", path: "/invoices", body: { customerName: "Dummy Customer Ltd", contactId: "{c2}", issueDate: "2025-05-15", dueDate: "2025-05-29", lineItems: [{ description: "Courier work", quantity: 3, unitPrice: 33.33, vatRate: 0 }, { description: "Waiting time", quantity: 1.5, unitPrice: 12, vatRate: 0 }], discount: 5, notes: "Thank you" }, save: "i1" },
  { name: "invoice: invalid", method: "POST", path: "/invoices", body: { customerName: "", issueDate: "2025-05-15", dueDate: "2025-05-01", lineItems: [] } },
  { name: "invoice: update", method: "PATCH", path: "/invoices/{i1}", body: { notes: "Thanks again" } },
  { name: "invoice: get", method: "GET", path: "/invoices/{i1}" },
  { name: "invoice: pdf", method: "GET", path: "/invoices/{i1}/pdf", file: true },
  { name: "invoice: mark sent", method: "POST", path: "/invoices/{i1}/mark-sent" },
  { name: "invoice: part payment", method: "POST", path: "/invoices/{i1}/payments", body: { amount: 50, paidAt: "2025-05-20" } },
  { name: "invoice: overpayment", method: "POST", path: "/invoices/{i1}/payments", body: { amount: 5000, paidAt: "2025-05-21" } },
  { name: "invoice: duplicate", method: "POST", path: "/invoices/{i1}/duplicate", save: "i2" },
  { name: "invoice: void", method: "POST", path: "/invoices/{i2}/void" },
  { name: "invoice: void twice", method: "POST", path: "/invoices/{i2}/void" },
  { name: "invoices: list", method: "GET", path: "/invoices" },
  { name: "platform: create", method: "POST", path: "/platform-earnings", body: { platform: "uber_eats", periodStart: "2025-04-28", periodEnd: "2025-05-04", grossEarnings: 300, tips: 20.4, bonuses: 10, fees: 18, payout: 312.4, payoutDate: "2025-05-03" }, save: "p1" },
  { name: "platform: duplicate", method: "POST", path: "/platform-earnings", body: { platform: "uber_eats", periodStart: "2025-04-28", periodEnd: "2025-05-04", grossEarnings: 300, payout: 312.4 } },
  { name: "platform: matches", method: "GET", path: "/platform-earnings/{p1}/matches" },
  { name: "platform: reconcile", method: "POST", path: "/platform-earnings/{p1}/reconcile", body: { transactionId: "{t1}" } },
  { name: "platform: list", method: "GET", path: "/platform-earnings" },
  { name: "platform: unreconcile", method: "POST", path: "/platform-earnings/{p1}/unreconcile" },
  { name: "recurring: create", method: "POST", path: "/recurring", body: { kind: "expense", description: "Phone contract", category: "Phone and internet", amount: 15, frequency: "monthly", startDate: "2025-04-10", endDate: "2025-06-30" }, save: "r1" },
  { name: "recurring: list", method: "GET", path: "/recurring" },
  { name: "recurring: run", method: "POST", path: "/recurring/run" },
  { name: "recurring: run again", method: "POST", path: "/recurring/run" },
  { name: "recurring: pause", method: "PATCH", path: "/recurring/{r1}", body: { active: false } },
  { name: "documents: upload, no reading", method: "POST", path: "/documents", form: { fields: { kind: "receipt", extract: "false" }, file: { path: "r01-fuel-clean.png", name: "fuel.png", type: "image/png" } }, save: "d1" },
  { name: "documents: same file again", method: "POST", path: "/documents", form: { fields: { kind: "receipt", extract: "false" }, file: { path: "r01-fuel-clean.png", name: "fuel-again.png", type: "image/png" } } },
  { name: "documents: text PDF read", method: "POST", path: "/documents", form: { fields: { kind: "receipt" }, file: { path: "r11-text.pdf", name: "receipt.pdf", type: "application/pdf" } }, save: "d2" },
  { name: "documents: disguised file", method: "POST", path: "/documents", form: { fields: { kind: "receipt" }, file: { bytes: Buffer.from("<html><script>x</script></html>"), name: "x.png", type: "image/png" } } },
  { name: "documents: no file", method: "POST", path: "/documents", form: { fields: { kind: "receipt" } } },
  { name: "documents: statement refused", method: "POST", path: "/documents", form: { fields: { kind: "bank_statement" }, file: { path: "r11-text.pdf", name: "s.pdf", type: "application/pdf" } } },
  { name: "documents: phone upload", phone: true, method: "POST", path: "/documents", form: { fields: { kind: "receipt", extract: "false" }, file: { path: "r07-month-name.png", name: "IMG_0042.png", type: "image/png" } } },
  { name: "documents: phone upload, text PDF read", phone: true, method: "POST", path: "/documents", form: { fields: { kind: "purchase_invoice" }, file: { generated: "cafe", name: "scan.pdf", type: "application/pdf" } }, check: (b) => b?.status === "needs_review" && b?.extraction?.gross === 7 && b?.extraction?.date === "2025-05-12" },
  { name: "documents: phone disguised file", phone: true, method: "POST", path: "/documents", form: { fields: { kind: "receipt" }, file: { bytes: Buffer.from("<html></html>"), name: "x.jpg", type: "image/jpeg" } } },
  { name: "documents: phone no file", phone: true, method: "POST", path: "/documents", form: { fields: { kind: "receipt" } } },
  { name: "documents: confirm", method: "POST", path: "/documents/{d1}/confirm", body: { kind: "expense", date: "2025-05-16", description: "Dummy fuel", category: "Fuel", amount: 54.2, vatAmount: 9.03 } },
  { name: "documents: attach", method: "POST", path: "/documents/{d2}/attach", body: { transactionId: "{t3}" } },
  { name: "documents: list", method: "GET", path: "/documents" },
  { name: "documents: get", method: "GET", path: "/documents/{d1}" },
  { name: "documents: file", method: "GET", path: "/documents/{d1}/file", file: true },
  { name: "imports: upload", method: "POST", path: "/imports", form: { file: { bytes: statementCsv, name: "statement.csv", type: "text/csv" } }, save: (b) => ({ b1: b.id, row0: b.rows?.[0]?.id, row1: b.rows?.[1]?.id }) },
  { name: "imports: phone upload", phone: true, method: "POST", path: "/imports", form: { file: { bytes: Buffer.concat([statementCsv, Buffer.from("\n20/05/2025,TESCO,,12.30,931.75")]), name: "statement-may.csv", type: "text/csv" } } },
  { name: "imports: same file", method: "POST", path: "/imports", form: { file: { bytes: statementCsv, name: "statement.csv", type: "text/csv" } } },
  { name: "imports: choices", method: "PATCH", path: "/imports/{b1}/rows", body: { rows: [{ id: "{row0}", decision: "skip" }, { id: "{row1}", decision: "import", category: "Fuel", description: "Shell fuel (edited)" }] } },
  { name: "imports: bad choice", method: "PATCH", path: "/imports/{b1}/rows", body: { rows: [{ id: randomUUID(), decision: "import" }] } },
  { name: "imports: get", method: "GET", path: "/imports/{b1}" },
  { name: "imports: export csv", method: "GET", path: "/imports/{b1}/export?format=csv", file: true },
  { name: "imports: export xlsx", method: "GET", path: "/imports/{b1}/export?format=xlsx", file: true },
  { name: "imports: commit", method: "POST", path: "/imports/{b1}/commit" },
  { name: "imports: commit again", method: "POST", path: "/imports/{b1}/commit" },
  { name: "imports: list", method: "GET", path: "/imports" },
  { name: "reports: dashboard", method: "GET", path: "/dashboard/summary" },
  { name: "reports: legacy dashboard", method: "GET", path: "/dashboard" },
  { name: "reports: P&L", method: "GET", path: `/reports/profit-and-loss?taxYear=${TY}` },
  { name: "reports: P&L range", method: "GET", path: "/reports/profit-and-loss?from=2025-05-01&to=2025-05-31" },
  { name: "reports: P&L bad", method: "GET", path: "/reports/profit-and-loss?taxYear=2025" },
  { name: "reports: cash flow", method: "GET", path: "/reports/cash-flow?from=2025-04-06&to=2025-06-30" },
  { name: "reports: tax summary", method: "GET", path: `/reports/tax-summary?taxYear=${TY}` },
  { name: "reports: self assessment", method: "GET", path: `/self-assessment/${TY}` },
  { name: "assistant: fuel", method: "POST", path: "/assistant/ask", body: { question: `How much did I spend on fuel in ${TY}?` } },
  { name: "assistant: empty", method: "POST", path: "/assistant/ask", body: { question: "" } },
  ...(["transactions", "mileage", "invoices", "platform-earnings", "profit-and-loss"] as const).flatMap((d) => [
    { name: `export ${d} csv`, method: "GET" as const, path: `/exports/${d}?format=csv&taxYear=${TY}`, file: true },
    { name: `export ${d} xlsx`, method: "GET" as const, path: `/exports/${d}?format=xlsx&from=2025-05-01&to=2025-05-31`, file: true },
  ]),
  { name: "export unknown", method: "GET", path: "/exports/secrets?format=csv", file: true },
  { name: "unknown business header", method: "GET", path: "/transactions", save: "__badbiz" },
];

// ---------------------------------------------------------------- run
const results: { name: string; ok: boolean; detail: string[] }[] = [];

beforeAll(async () => {
  generated.cafe = await textPdf(["DUMMY CAFE LTD", "12 High Street", "Date: 12/05/2025", "Sandwich 4.20", "Coffee 2.80", "VAT 20% 1.17", "TOTAL 7.00", "Paid by card"]);
  if (!ANON || !SERVICE) throw new Error("Set SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY (local stack values).");
  // An invited, confirmed dummy user on the LOCAL stack.
  const admin = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const inv = await admin.from("beta_invites").insert({ email, note: "parity test" });
  if (inv.error) throw new Error(`invite failed: ${inv.error.message}`);
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw new Error(`user create failed: ${created.error.message}`);
  const sb = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const signIn = await sb.auth.signInWithPassword({ email, password });
  if (signIn.error) throw new Error(`sign-in failed: ${signIn.error.message}`);
  adapter = createSupabaseApi({ supabase: sb, url: URL_, anonKey: ANON, businessId: () => sbBusiness, reader });
}, 60_000);

afterAll(() => {
  const failed = results.filter((r) => !r.ok);
  console.log(`\nreference: ${results.length - failed.length}/${results.length} requests match the API server's recorded answers (recorded ${REFERENCE.capturedOn})`);
  for (const r of failed) console.log(`  MISMATCH ${r.name}\n    ${r.detail.join("\n    ")}`);
});

describe("Supabase adapter vs the API server's recorded answers", () => {
  const vars: Record<string, string> = {};
  const fill = (v: unknown): unknown => {
    if (typeof v === "string") return v.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? `missing-${k}`);
    if (Array.isArray(v)) return v.map(fill);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fill(x)]));
    return v;
  };
  const nS = normaliser();
  const today = new Date().toISOString().slice(0, 10);
  const recorded = new Map(REFERENCE.steps.map((r) => [r.name, r]));
  it("the record covers every step", () => {
    expect(steps.filter((s) => !recorded.has(s.name)).map((s) => s.name)).toEqual([]);
    expect(REFERENCE.steps.length).toBe(steps.length);
  });

  for (const s of steps) {
    it(s.name, async () => {
      if (s.save === "__badbiz") sbBusiness = "not-a-uuid";
      const a = await viaAdapter({ ...s, body: fill(s.body) }, fill(s.path) as string);
      if (s.save && s.save !== "__badbiz") {
        const grab = (b: any) => (typeof s.save === "function" ? s.save(b) : { [s.save as string]: b?.id ?? b?.transaction?.id ?? b?.earning?.id });
        Object.assign(vars, grab(a.body));
        if (s.save === "biz") sbBusiness = vars.biz;
      }
      const e = recorded.get(s.name)!;
      const [dE, dA] = [dated(REFERENCE.capturedOn, s.name), dated(today, s.name)];
      const detail: string[] = [];
      if (e.status !== a.status) detail.push(`status ${e.status} vs ${a.status}`);
      if (e.file || a.file) {
        if (!e.file || !a.file) detail.push(`file on one side only: ${JSON.stringify(e.file ? a.body : e.body).slice(0, 200)}`);
        else {
          const name = (a.file.name ?? "").replace(/statement-([0-9a-f]{8})/, (m, p) => (vars.b1?.startsWith(p) ? "statement-<batch>" : m));
          if (e.file.name !== name) detail.push(`file name ${e.file.name} vs ${a.file.name}`);
          if (e.file.type !== a.file.type.split(";")[0]) detail.push(`type ${e.file.type} vs ${a.file.type}`);
          const ca = await fileContent(a.file);
          if (ca.kind !== e.file.kind) detail.push(`kind ${e.file.kind} vs ${ca.kind}`);
          else if (ca.kind === "pdf") {
            if (e.file.text !== ca.text) detail.push(...diff(String(e.file.text).split("\n"), ca.text.split("\n")));
            if (e.file.pages !== ca.pages) detail.push(`pages ${e.file.pages} vs ${ca.pages}`);
          } else {
            const sep = ca.kind === "xlsx" ? "\n" : "\r\n";
            const [te, ta] = [dE(e.file.text), dA(nS(ca.text))];
            if (te !== ta) detail.push(...diff(String(te).split(sep), String(ta).split(sep)));
          }
        }
      } else {
        detail.push(...diff(dE(e.body), dA(nS(a.body))));
      }
      if (s.check && !s.check(a.body)) detail.push(`check failed: ${JSON.stringify(a.body).slice(0, 300)}`);
      results.push({ name: s.name, ok: detail.length === 0, detail });
      expect(detail, `${s.name}`).toEqual([]);
    });
  }
});
