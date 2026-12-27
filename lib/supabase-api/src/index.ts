/**
 * The LECOVA API on Supabase.
 *
 * Answers the same paths, with the same response shapes and error format, as
 * the old API server (removed in stage 11), so the apps' screens work unchanged:
 *
 *   api.request('/transactions?taxYear=2025-26')         -> TransactionDto[]
 *   api.request('/transactions', { body: {...} })         -> TransactionDto
 *   api.file('/invoices/<id>/pdf')                        -> { blob, filename }
 *
 * Where the data comes from:
 *   - tables, read and written as the signed-in user, so Row Level Security,
 *     column grants, triggers and foreign keys decide what is allowed;
 *   - database functions (/rpc) for every rule that must not be skipped
 *     (duplicate checks, invoice numbering, imports, matching payouts);
 *   - Edge Functions for reports, the assistant, exports, invoice PDFs and the
 *     server-side check of every uploaded file;
 *   - the on-device reader (lib/ocr-engine) for reading receipts and statements.
 *
 * Input is checked with the same schemas as the API server (lib/contracts) for
 * the same messages, but the database enforces every rule on its own: this
 * file is a translation layer, not a security boundary.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  BusinessInput,
  BusinessUpdate,
  ContactInput,
  ContactUpdate,
  DOCUMENT_KINDS,
  DocumentConfirmInput,
  ImportRowsDecisionInput,
  InviteInput,
  InvoiceInput,
  InvoicePaymentInput,
  InvoiceUpdate,
  JourneyInput,
  PlatformEarningInput,
  RecurringInput,
  TransactionInput,
  TransactionUpdate,
  VehicleInput,
  VehicleUpdate,
  type DocumentExtraction,
  type MeDto,
} from "@workspace/contracts";
import {
  ACCEPTED_BY_KIND,
  detectFileType,
  suggestExpenseCategory,
  suggestIncomeCategory,
  unsupportedMessage,
  type ParsedStatement,
} from "@workspace/doc-parsing";
import type { Business, DocumentRecord, Invoice, Mileage, PlatformEarning, Transaction, Vehicle } from "@workspace/accounting-core/records";
import {
  businessDto,
  contactDto,
  documentDto,
  importBatchDto,
  invoiceDto,
  journeyDto,
  platformDto,
  transactionDto,
  vehicleDto,
} from "@workspace/accounting-core/dto";
import { isTaxYear, taxYearRange, todayISO } from "@workspace/accounting-core/periods";
// The API server's own schema for the original POST /mileage body.
import { CreateMileageBody as LegacyJourney } from "@workspace/api-zod";
import { SupabaseApiError, badRequest, fromPostgrest, notFound, type PostgrestLikeError } from "./errors";
import { plain, toColumns, toRow } from "./rows";

export { SupabaseApiError } from "./errors";
export { toRow } from "./rows";

export interface StatementReading {
  sourceType: "csv" | "xlsx" | "pdf";
  statement: ParsedStatement;
  balanceCheck: { ok: boolean; message: string } | null;
}

/** Reads documents on the device (lib/ocr-engine). Gets the file's bytes, so it works the same in a browser and on a phone. */
export interface DocumentReader {
  readReceipt(bytes: Uint8Array, filename: string, kind: string): Promise<DocumentExtraction>;
  readStatement(bytes: Uint8Array, filename: string): Promise<StatementReading>;
}

/**
 * A file to upload. Browsers pass a FormData with a Blob (as for the API
 * server); React Native, whose Blob cannot hand back its bytes reliably,
 * passes one of these through ApiRequest.upload instead.
 */
export interface UploadFile {
  name: string;
  size: number;
  bytes(): Promise<Uint8Array>;
}

/** The bytes of a Blob, also where Blob.arrayBuffer() is missing (older React Native). */
export async function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") return new Uint8Array(await blob.arrayBuffer());
  return new Uint8Array(await new Response(blob).arrayBuffer());
}

export const uploadFromBlob = (blob: Blob, name?: string): UploadFile => ({
  name: name ?? (blob as File).name ?? "upload",
  size: blob.size,
  bytes: () => blobBytes(blob),
});

export interface SupabaseApiOptions {
  supabase: SupabaseClient;
  /** Project URL, e.g. http://127.0.0.1:54321, used for Edge Functions. */
  url: string;
  /** The public anon key (never the service-role key). */
  anonKey: string;
  /** The business picked in the app (X-Business-Id on the API server). */
  businessId: () => string | null;
  reader?: DocumentReader;
  newId?: () => string;
}

export interface ApiRequest {
  method?: string;
  body?: unknown;
  form?: FormData;
  /** Instead of form: plain fields and a file (React Native). */
  upload?: { fields?: Record<string, string>; file?: UploadFile };
}

/** The fields and file of an upload request, from either form. */
function uploadParts(init: ApiRequest): { field: (name: string) => string | undefined; file: UploadFile | null } {
  if (init.upload) {
    return { field: (n) => init.upload!.fields?.[n], file: init.upload.file ?? null };
  }
  const form = init.form;
  const raw = form?.get("file");
  return {
    field: (n) => {
      const v = form?.get(n);
      return typeof v === "string" ? v : undefined;
    },
    file: typeof Blob !== "undefined" && raw instanceof Blob ? uploadFromBlob(raw) : null,
  };
}

export interface ApiResult<T = unknown> {
  status: number;
  body: T;
}

export interface SupabaseApi {
  /** Resolves to the response body; throws SupabaseApiError like the API server's error responses. */
  request<T>(path: string, init?: ApiRequest): Promise<T>;
  /** As request, with the HTTP status the API server would have used (200, 201, 204). */
  call<T>(path: string, init?: ApiRequest): Promise<ApiResult<T>>;
  /** Files: documents, invoice PDFs, exports. */
  file(path: string): Promise<{ blob: Blob; filename: string | null }>;
  /** Forget cached business memberships (after sign-out or switching account). */
  reset(): void;
}

type Ctx = { userId: string; token: string };
type Biz = Ctx & { business: Business; role: string };
type Handler = (m: RegExpExecArray, q: URLSearchParams, init: ApiRequest) => Promise<ApiResult>;

const UUID_RE = /^[0-9a-f-]{36}$/i;
const PAGE = 1000; // PostgREST max_rows
const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
const READ_FAILED = "The document could not be read automatically.";

const ok = <T>(body: T, status = 200): ApiResult<T> => ({ status, body });

function parse<T extends z.ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new SupabaseApiError(400, "validation_error", "Some details need attention", result.error.flatten());
  return result.data;
}

function id(value: string): string {
  if (!UUID_RE.test(value)) throw notFound();
  return value;
}

function str(q: URLSearchParams, name: string): string | undefined {
  const v = q.get(name);
  return v ? v : undefined;
}

function date(q: URLSearchParams, name: string): string | undefined {
  const v = str(q, name);
  if (v !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw badRequest(`${name} must be YYYY-MM-DD`);
  return v;
}

function taxYearFilter(q: URLSearchParams): { from: string; to: string } | null {
  const taxYear = str(q, "taxYear");
  if (!taxYear) return null;
  if (!isTaxYear(taxYear)) throw badRequest("taxYear must look like 2025-26");
  return taxYearRange(taxYear);
}

/** Same clean-up of file names as the API server. */
const cleanName = (name: string) => (name || "upload").replace(/[^\w.\- ()]/g, "_").slice(0, 120);

async function run<T>(p: PromiseLike<{ data: T | null; error: PostgrestLikeError | null }>): Promise<T> {
  const { data, error } = await p;
  if (error) throw fromPostgrest(error);
  return data as T;
}

export function createSupabaseApi(opts: SupabaseApiOptions): SupabaseApi {
  const sb = opts.supabase;
  const newId = opts.newId ?? (() => crypto.randomUUID());
  const members = new Map<string, { at: number; value: Promise<{ business: Business; role: string }> }>();

  // ------------------------------------------------------------- session and business

  async function signedIn(): Promise<Ctx> {
    const { data } = await sb.auth.getSession();
    const s = data.session;
    if (!s) throw new SupabaseApiError(401, "unauthenticated", "Please sign in to continue.");
    return { userId: s.user.id, token: s.access_token };
  }

  async function membership(userId: string, requested: string | null) {
    let q = sb.from("business_members").select("role, business:businesses(*)").eq("profile_id", userId);
    if (requested) q = q.eq("business_id", requested);
    const data = await run<{ role: string; business: Record<string, unknown> | null }[]>(q as never);
    const found = (data ?? [])
      .filter((m) => m.business)
      .map((m) => ({ role: m.role, business: toRow<Business>("businesses", m.business!) }))
      .sort((a, b) => (a.business.createdAt?.getTime() ?? 0) - (b.business.createdAt?.getTime() ?? 0));
    if (!found.length) {
      if (requested) throw new SupabaseApiError(404, "not_found", "Business not found");
      throw new SupabaseApiError(409, "needs_onboarding", "Set up your business details to start.");
    }
    return found[0];
  }

  /** The API server's requireBusiness("read" | "write"). */
  async function biz(access: "read" | "write"): Promise<Biz> {
    const ctx = await signedIn();
    const requested = opts.businessId();
    if (requested && !UUID_RE.test(requested)) throw new SupabaseApiError(400, "bad_business", "Invalid business id.");
    const key = `${ctx.userId}|${requested ?? ""}`;
    let hit = members.get(key);
    if (!hit || Date.now() - hit.at > 10_000) {
      hit = { at: Date.now(), value: membership(ctx.userId, requested) };
      members.set(key, hit);
      hit.value.catch(() => members.delete(key));
    }
    const m = await hit.value;
    if (access === "write" && m.role === "viewer") {
      throw new SupabaseApiError(403, "forbidden", "You have view-only access to this business.");
    }
    return { ...ctx, ...m };
  }

  // ------------------------------------------------------------- helpers

  /** Rows in pages of 1,000 (PostgREST's limit), up to `limit`. Ordering must be stable. */
  async function pages<T>(build: () => any, limit = Infinity, offset = 0): Promise<T[]> {
    const out: T[] = [];
    for (let start = offset; out.length < limit; start += PAGE) {
      const end = Math.min(start + PAGE, offset + limit) - 1;
      const data = await run<T[]>(build().range(start, end));
      out.push(...(data ?? []));
      if (!data || data.length < end - start + 1) break;
    }
    return out;
  }

  function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    return run<T>(sb.rpc(name, args) as never);
  }

  async function fn(name: string, sub: string, init: { method?: string; body?: unknown; query?: string } = {}): Promise<Response> {
    const { token } = await signedIn();
    const headers: Record<string, string> = { apikey: opts.anonKey, Authorization: `Bearer ${token}` };
    const business = opts.businessId();
    if (business) headers["X-Business-Id"] = business;
    if (init.body !== undefined) headers["Content-Type"] = "application/json";
    let res: Response;
    try {
      res = await fetch(`${opts.url.replace(/\/$/, "")}/functions/v1/${name}${sub}${init.query ? `?${init.query}` : ""}`, {
        method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
        headers,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      });
    } catch {
      throw new SupabaseApiError(503, "offline", "LECOVA could not be reached. Check your connection and try again.");
    }
    if (!res.ok) {
      let body: { error?: string; message?: string; details?: unknown } = {};
      try {
        body = await res.json();
      } catch {
        /* not JSON */
      }
      const fallback = res.status === 429 ? "Too many requests. Please wait a moment." : `Request failed (${res.status})`;
      throw new SupabaseApiError(res.status, body.error ?? "error", body.message ?? fallback, body.details);
    }
    return res;
  }

  async function fnJson(name: string, sub: string, init: { method?: string; body?: unknown; query?: string } = {}) {
    const res = await fn(name, sub, init);
    return ok(await res.json(), res.status);
  }

  const one = async <T>(table: string, build: () => any, what: string): Promise<T> => {
    const data = await run<Record<string, unknown> | null>(build().maybeSingle());
    if (!data) throw notFound(what);
    return toRow<T>(table, data);
  };

  const loadTxn = (b: Biz, txnId: string) =>
    one<Transaction>("accounting_transactions", () =>
      sb.from("accounting_transactions").select("*").eq("id", id(txnId)).eq("business_id", b.business.id).is("deleted_at", null), "Transaction");
  const loadDoc = (b: Biz, docId: string) =>
    one<DocumentRecord>("documents", () =>
      sb.from("documents").select("*").eq("id", id(docId)).eq("business_id", b.business.id).is("deleted_at", null), "Document");
  const loadInvoice = (b: Biz, invId: string) =>
    one<Invoice>("invoices", () => sb.from("invoices").select("*").eq("id", id(invId)).eq("business_id", b.business.id), "Invoice");
  const loadEarning = (b: Biz, eId: string) =>
    one<PlatformEarning>("platform_earnings", () =>
      sb.from("platform_earnings").select("*").eq("id", id(eId)).eq("business_id", b.business.id).is("deleted_at", null), "Platform statement");
  const loadBatch = (b: Biz, batchId: string) =>
    one<Record<string, unknown>>("import_batches", () =>
      sb.from("import_batches").select("*").eq("id", id(batchId)).eq("business_id", b.business.id), "Import");
  const batchRows = (batchId: string) =>
    pages<Record<string, unknown>>(() => sb.from("import_rows").select("*").eq("batch_id", batchId).order("row_index").order("id"))
      .then((rows) => rows.map((r) => toRow<never>("import_rows", r)));
  const batchWithRows = async (batch: Record<string, unknown>) =>
    importBatchDto(batch as never, await batchRows(String(batch.id)));

  // ------------------------------------------------------------- files

  /** Upload to private storage, then the server-side check (documents-intake), as the API server's upload routes do. */
  async function uploadChecked(b: Biz, file: UploadFile, filename: string, kind: string) {
    if (!file.size) throw new SupabaseApiError(400, "no_file", "Choose a file to upload.");
    if (file.size > MAX_UPLOAD_BYTES) throw new SupabaseApiError(413, "file_too_large", "The file is too large.");
    const bytes = await file.bytes();
    if (!bytes.length) throw new SupabaseApiError(400, "no_file", "Choose a file to upload.");
    if (bytes.length > MAX_UPLOAD_BYTES) throw new SupabaseApiError(413, "file_too_large", "The file is too large.");
    const detected = detectFileType(bytes, filename);
    if (!detected || !ACCEPTED_BY_KIND[kind as keyof typeof ACCEPTED_BY_KIND]?.includes(detected.category)) {
      throw new SupabaseApiError(415, "unsupported_file", unsupportedMessage(kind));
    }
    const storageKey = `${b.business.id}/${newId()}`;
    const { error } = await sb.storage.from("documents").upload(storageKey, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, { contentType: detected.mimeType, upsert: false });
    if (error) {
      const status = Number((error as { statusCode?: string | number }).statusCode ?? 0);
      if (status === 413) throw new SupabaseApiError(413, "file_too_large", "The file is too large.");
      if (status === 403) throw new SupabaseApiError(403, "forbidden", "You do not have permission to do that");
      throw new SupabaseApiError(502, "upload_failed", "The file could not be uploaded. Please try again.");
    }
    const res = await fnJson("documents-intake", "", { body: { businessId: b.business.id, storageKey, filename, kind } });
    const body = res.body as { duplicate: boolean; document: Record<string, unknown> };
    return { duplicate: body.duplicate, document: toRow<DocumentRecord>("documents", body.document), bytes };
  }

  async function extractAndSave(doc: DocumentRecord, bytes: Uint8Array) {
    let extraction: DocumentExtraction | null = null;
    let error: string | null = null;
    try {
      if (!opts.reader) throw new Error(READ_FAILED);
      extraction = await opts.reader.readReceipt(bytes, doc.filename, doc.kind);
    } catch (err) {
      error = err instanceof Error && err.message && err.message.length < 200 ? err.message : READ_FAILED;
    }
    const row = await rpc<Record<string, unknown>>("save_document_extraction", {
      p_document_id: doc.id,
      p_extraction: extraction,
      p_error: error,
    });
    return documentDto(toRow<DocumentRecord>("documents", row));
  }

  async function download(storageKey: string): Promise<Blob> {
    const { data, error } = await sb.storage.from("documents").download(storageKey);
    if (error || !data) throw notFound("File");
    return data;
  }

  const filenameOf = (res: Response) => /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? null;

  // ------------------------------------------------------------- routes

  const routes: [string, RegExp, Handler][] = [];
  const route = (method: string, pattern: string, handler: Handler) =>
    routes.push([method, new RegExp(`^${pattern.replace(/:(\w+)/g, "([^/]+)")}$`), handler]);

  // --- account and businesses
  route("GET", "/me", async () => {
    const ctx = await signedIn();
    const access = await rpc<{ emailConfirmed: boolean; hasAccess: boolean; isAdmin: boolean }>("my_access", {});
    if (!access.emailConfirmed) {
      throw new SupabaseApiError(403, "email_not_verified", "Please verify your email address using the link we sent you, then sign in again.");
    }
    if (!access.hasAccess) {
      throw new SupabaseApiError(403, "not_invited", "LECOVA is in an invite-only beta and this email has not been invited yet.");
    }
    const profile = await run<{ id: string; email: string | null; full_name: string | null } | null>(
      sb.from("profiles").select("id, email, full_name").eq("id", ctx.userId).maybeSingle() as never,
    );
    const rows = await run<{ role: string; business: Record<string, unknown> | null }[]>(
      sb.from("business_members").select("role, business:businesses(*)").eq("profile_id", ctx.userId) as never,
    );
    const businesses = (rows ?? [])
      .filter((m) => m.business)
      .map((m) => ({ role: m.role, business: toRow<Business>("businesses", m.business!) }))
      .sort((a, b) => (a.business.createdAt?.getTime() ?? 0) - (b.business.createdAt?.getTime() ?? 0))
      .map((m) => businessDto(m.business, m.role));
    const me: MeDto = {
      profile: { id: ctx.userId, email: profile?.email ?? null, fullName: profile?.full_name ?? "" },
      businesses,
      isAdmin: access.isAdmin,
    };
    return ok(me);
  });

  route("POST", "/businesses", async (_m, _q, init) => {
    await signedIn();
    const input = parse(BusinessInput, init.body);
    const row = await rpc<Record<string, unknown>>("create_business", { p_input: input });
    members.clear();
    return ok(businessDto(toRow<Business>("businesses", row), "owner"), 201);
  });

  route("PATCH", "/businesses/current", async (_m, _q, init) => {
    const b = await biz("write");
    if (b.role !== "owner") throw new SupabaseApiError(403, "forbidden", "Only the business owner can change these settings.");
    const input = parse(BusinessUpdate, init.body);
    const row = await run<Record<string, unknown>>(
      sb.from("businesses").update(toColumns(input)).eq("id", b.business.id).select("*").single() as never,
    );
    members.clear();
    return ok(businessDto(toRow<Business>("businesses", row), b.role));
  });

  // --- contacts
  route("GET", "/contacts", async (_m, q) => {
    const b = await biz("read");
    const kind = str(q, "kind");
    const rows = await pages<Record<string, unknown>>(() =>
      sb.from("clients").select("*").eq("business_id", b.business.id).order("name").order("id"));
    return ok(
      rows
        .map((r) => toRow<never>("clients", r) as { kind: string; archived: boolean })
        .filter((c) => !kind || c.kind === kind || c.kind === "both")
        .filter((c) => str(q, "includeArchived") === "true" || !c.archived)
        .map((c) => contactDto(c as never)),
    );
  });

  route("POST", "/contacts", async (_m, _q, init) => {
    const b = await biz("write");
    const input = parse(ContactInput, init.body);
    const row = await run<Record<string, unknown>>(
      sb.from("clients").insert({ ...toColumns(input), email: input.email || null, business_id: b.business.id }).select("*").single() as never,
    );
    return ok(contactDto(toRow("clients", row)), 201);
  });

  route("PATCH", "/contacts/:id", async (m, _q, init) => {
    const b = await biz("write");
    const input = parse(ContactUpdate, init.body);
    const cols = toColumns(input);
    if (input.email !== undefined) cols.email = input.email || null;
    const row = await run<Record<string, unknown> | null>(
      sb.from("clients").update(cols).eq("id", id(m[1])).eq("business_id", b.business.id).select("*").maybeSingle() as never,
    );
    if (!row) throw notFound("Contact");
    return ok(contactDto(toRow("clients", row)));
  });

  // --- beta invites (administrators; the database checks)
  const inviteRow = (r: Record<string, unknown>) => plain(toRow("beta_invites", r));
  route("GET", "/admin/invites", async () => {
    await signedIn();
    const rows = await rpc<Record<string, unknown>[]>("admin_list_invites", {});
    return ok(rows.map(inviteRow));
  });
  route("POST", "/admin/invites", async (_m, _q, init) => {
    await signedIn();
    const input = parse(InviteInput, init.body);
    const row = await rpc<Record<string, unknown>>("admin_invite", { p_email: input.email, p_note: input.note ?? null });
    return ok(inviteRow(row), 201);
  });
  route("POST", "/admin/invites/:id/revoke", async (m) => {
    await signedIn();
    const row = await rpc<Record<string, unknown>>("admin_revoke_invite", { p_invite_id: id(m[1]) });
    return ok(inviteRow(row));
  });

  // --- transactions
  route("GET", "/transactions", async (_m, q) => {
    const b = await biz("read");
    const r = taxYearFilter(q);
    const from = date(q, "from");
    const to = date(q, "to");
    const kind = str(q, "kind");
    const category = str(q, "category");
    const vehicleId = str(q, "vehicleId");
    const text = str(q, "q");
    const limit = Math.min(Number(str(q, "limit") ?? 500) || 500, 2000);
    const offset = Math.max(Number(str(q, "offset") ?? 0) || 0, 0);
    const rows = await pages<Record<string, unknown>>(() => {
      let s = sb.from("accounting_transactions").select("*").eq("business_id", b.business.id).is("deleted_at", null);
      if (r) s = s.gte("date", r.from).lte("date", r.to);
      if (from) s = s.gte("date", from);
      if (to) s = s.lte("date", to);
      if (kind === "income" || kind === "expense") s = s.eq("kind", kind);
      if (category) s = s.eq("category", category);
      if (vehicleId) s = s.eq("vehicle_id", vehicleId);
      if (text) {
        const pattern = `%${text.replace(/[%_\\]/g, "\\$&").slice(0, 100)}%`.replace(/["\\]/g, "\\$&");
        s = s.or(`description.ilike."${pattern}",category.ilike."${pattern}"`);
      }
      return s.order("date", { ascending: false }).order("created_at", { ascending: false }).order("id");
    }, limit, offset);
    return ok(rows.map((t) => transactionDto(toRow("accounting_transactions", t))));
  });

  route("POST", "/transactions", async (_m, _q, init) => {
    const b = await biz("write");
    const input = parse(TransactionInput, init.body);
    const res = await rpc<{ created: boolean; transaction: Record<string, unknown> }>("create_transaction", {
      p_business_id: b.business.id,
      p_input: input,
    });
    return ok(transactionDto(toRow("accounting_transactions", res.transaction)), res.created ? 201 : 200);
  });

  route("GET", "/transactions/:id", async (m) => ok(transactionDto(await loadTxn(await biz("read"), m[1]))));

  route("PATCH", "/transactions/:id", async (m, _q, init) => {
    const b = await biz("write");
    const existing = await loadTxn(b, m[1]);
    const input = parse(TransactionUpdate, init.body);
    const amountPence = input.amount !== undefined ? Math.round(input.amount * 100) : Math.round(Number(existing.amount) * 100);
    const vatPence =
      input.vatAmount !== undefined
        ? input.vatAmount === null ? null : Math.round(input.vatAmount * 100)
        : existing.vatAmount === null ? null : Math.round(Number(existing.vatAmount) * 100);
    if (vatPence !== null && vatPence > amountPence) throw badRequest("VAT cannot exceed the gross amount");
    const kind = input.kind ?? existing.kind;
    const cols: Record<string, unknown> = {
      kind,
      date: input.date ?? existing.date,
      description: input.description ?? existing.description,
      category: input.category ?? existing.category,
      amount: amountPence / 100,
      vat_amount: vatPence === null ? null : vatPence / 100,
      vat_rate: input.vatRate !== undefined ? input.vatRate : existing.vatRate === null ? null : Number(existing.vatRate),
      allowable: kind === "income" ? false : (input.allowable ?? existing.allowable),
      business_use_percent: input.businessUsePercent ?? existing.businessUsePercent,
    };
    for (const k of ["paymentMethod", "source", "notes", "contactId", "vehicleId"] as const) {
      if (input[k] !== undefined) cols[k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)] = input[k];
    }
    const row = await run<Record<string, unknown>>(
      sb.from("accounting_transactions").update(cols).eq("id", existing.id).eq("business_id", b.business.id).select("*").single() as never,
    );
    return ok(transactionDto(toRow("accounting_transactions", row)));
  });

  route("DELETE", "/transactions/:id", async (m) => {
    const b = await biz("write");
    const existing = await loadTxn(b, m[1]);
    if (existing.platformEarningId) throw badRequest("This deposit is matched to a platform statement. Unmatch it first.");
    await run(sb.from("accounting_transactions").update({ deleted_at: new Date().toISOString() }).eq("id", existing.id).eq("business_id", b.business.id) as never);
    return ok(undefined, 204);
  });

  // --- documents (receipts, invoices, platform statements)
  route("POST", "/documents", async (_m, _q, init) => {
    const b = await biz("write");
    const { field, file } = uploadParts(init);
    const rawKind = field("kind");
    const kind = typeof rawKind === "string" && (DOCUMENT_KINDS as readonly string[]).includes(rawKind) ? rawKind : "receipt";
    if (kind === "bank_statement") throw badRequest("Upload bank statements through the statement import instead.");
    if (!file) throw new SupabaseApiError(400, "no_file", "Choose a file to upload.");
    const filename = cleanName(file.name || "upload");
    const { duplicate, document, bytes } = await uploadChecked(b, file, filename, kind);
    if (duplicate) return ok({ ...documentDto(document), duplicateOf: document.id }, 200);
    const extract = field("extract") !== "false" && kind !== "vehicle" && kind !== "other";
    return ok(extract ? await extractAndSave(document, bytes) : documentDto(document), 201);
  });

  route("GET", "/documents", async (_m, q) => {
    const b = await biz("read");
    const status = str(q, "status");
    const rows = await pages<Record<string, unknown>>(() =>
      sb.from("documents").select("*").eq("business_id", b.business.id).is("deleted_at", null)
        .order("created_at", { ascending: false }).order("id"), 500);
    return ok(rows.map((d) => toRow<DocumentRecord>("documents", d)).filter((d) => !status || d.status === status).map(documentDto));
  });

  route("GET", "/documents/:id", async (m) => ok(documentDto(await loadDoc(await biz("read"), m[1]))));

  route("POST", "/documents/:id/reprocess", async (m) => {
    const b = await biz("write");
    const doc = await loadDoc(b, m[1]);
    if (doc.status === "confirmed") throw new SupabaseApiError(409, "bad_state", "This document is already confirmed.");
    return ok(await extractAndSave(doc, await blobBytes(await download(doc.storageKey))));
  });

  route("POST", "/documents/:id/confirm", async (m, _q, init) => {
    const b = await biz("write");
    const doc = await loadDoc(b, m[1]);
    if (doc.status === "confirmed" && doc.transactionId) {
      throw new SupabaseApiError(409, "already_confirmed", "This document has already been saved as a record.", { transactionId: doc.transactionId });
    }
    const input = parse(DocumentConfirmInput, init.body);
    const res = await rpc<{ document: Record<string, unknown>; transaction: Record<string, unknown> }>("confirm_document", {
      p_document_id: doc.id,
      p_input: input,
    });
    return ok(
      {
        document: documentDto(toRow<DocumentRecord>("documents", res.document)),
        transaction: transactionDto(toRow("accounting_transactions", res.transaction)),
      },
      201,
    );
  });

  route("POST", "/documents/:id/attach", async (m, _q, init) => {
    const b = await biz("write");
    const doc = await loadDoc(b, m[1]);
    const { transactionId } = parse(z.object({ transactionId: z.string().uuid() }), init.body);
    const row = await rpc<Record<string, unknown>>("attach_document", { p_document_id: doc.id, p_transaction_id: transactionId });
    return ok(documentDto(toRow<DocumentRecord>("documents", row)));
  });

  route("POST", "/documents/:id/discard", async (m) => {
    const b = await biz("write");
    const doc = await loadDoc(b, m[1]);
    if (doc.status === "confirmed") throw new SupabaseApiError(409, "bad_state", "Confirmed documents are kept with their record.");
    // The stored file is kept, as on the API server, so nothing is lost by accident.
    const row = await run<Record<string, unknown>>(
      sb.from("documents").update({ status: "discarded" }).eq("id", doc.id).select("*").single() as never,
    );
    return ok(documentDto(toRow<DocumentRecord>("documents", row)));
  });

  // --- bank statement imports
  route("POST", "/imports", async (_m, _q, init) => {
    const b = await biz("write");
    const { file } = uploadParts(init);
    if (!file) throw new SupabaseApiError(400, "no_file", "Choose a file to upload.");
    const filename = cleanName(file.name || "upload");
    const { duplicate, document, bytes } = await uploadChecked(b, file, filename, "bank_statement");
    if (duplicate) {
      const existing = await run<{ id: string }[]>(
        sb.from("import_batches").select("id").eq("document_id", document.id).order("created_at", { ascending: false }).limit(1) as never,
      );
      throw new SupabaseApiError(409, "duplicate_file", "This statement file has already been uploaded.", { batchId: existing?.[0]?.id ?? null });
    }
    let reading: StatementReading;
    try {
      if (!opts.reader) throw new Error("no reader");
      reading = await opts.reader.readStatement(bytes, filename);
    } catch {
      throw new SupabaseApiError(422, "unreadable", "This statement could not be read. Try the CSV or Excel export from your online banking.");
    }
    const st = reading.statement;
    const pounds = (p: number | null) => (p === null ? null : p / 100);
    const batch = await rpc<Record<string, unknown>>("create_import_batch", {
      p_business_id: b.business.id,
      p_input: {
        documentId: document.id,
        sourceType: reading.sourceType,
        openingBalance: pounds(st.openingBalance),
        closingBalance: pounds(st.closingBalance),
        balanceCheck: reading.balanceCheck,
        warnings: st.warnings,
        rows: st.rows.map((r) => {
          const kind = r.moneyIn !== null ? "income" : r.moneyOut !== null ? "expense" : null;
          return {
            date: r.date,
            description: r.description,
            moneyIn: pounds(r.moneyIn),
            moneyOut: pounds(r.moneyOut),
            balance: pounds(r.balance),
            confidence: Number(r.confidence.toFixed(2)),
            suggestedCategory: kind === "income" ? suggestIncomeCategory(r.description) : kind === "expense" ? suggestExpenseCategory(r.description) : null,
            raw: r.raw,
            issues: r.issues,
          };
        }),
      },
    });
    return ok(await batchWithRows(toRow("import_batches", batch)), 201);
  });

  route("GET", "/imports", async () => {
    const b = await biz("read");
    const rows = await run<Record<string, unknown>[]>(
      sb.from("import_batches").select("*").eq("business_id", b.business.id).order("created_at", { ascending: false }).order("id").limit(100) as never,
    );
    return ok(rows.map((r) => importBatchDto(toRow("import_batches", r))));
  });

  route("GET", "/imports/:id", async (m) => ok(await batchWithRows(await loadBatch(await biz("read"), m[1]))));

  route("PATCH", "/imports/:id/rows", async (m, _q, init) => {
    const b = await biz("write");
    const batch = await loadBatch(b, m[1]);
    if (batch.status !== "review") throw new SupabaseApiError(409, "bad_state", "This import is closed.");
    const input = parse(ImportRowsDecisionInput, init.body);
    if (input.rows.length) await rpc("set_import_decisions", { p_batch_id: batch.id, p_rows: input.rows });
    return ok(await batchWithRows(batch));
  });

  route("POST", "/imports/:id/commit", async (m) => {
    const b = await biz("write");
    const batch = await loadBatch(b, m[1]);
    const res = await rpc<{ created: number; batch: Record<string, unknown> }>("commit_import", { p_batch_id: batch.id });
    return ok({ created: res.created, batch: await batchWithRows(toRow("import_batches", res.batch)) });
  });

  route("POST", "/imports/:id/discard", async (m) => {
    const b = await biz("write");
    const batch = await loadBatch(b, m[1]);
    await rpc("discard_import", { p_batch_id: batch.id });
    return ok({ ok: true });
  });

  // --- invoices
  route("GET", "/invoices", async (_m, q) => {
    const b = await biz("read");
    const rows = await pages<Record<string, unknown>>(() =>
      sb.from("invoices").select("*").eq("business_id", b.business.id)
        .order("issue_date", { ascending: false }).order("invoice_number", { ascending: false }).order("id"));
    const today = todayISO();
    const status = str(q, "status");
    return ok(rows.map((r) => invoiceDto(toRow<Invoice>("invoices", r), today)).filter((i) => !status || i.displayStatus === status));
  });

  route("POST", "/invoices", async (_m, _q, init) => {
    const b = await biz("write");
    const input = parse(InvoiceInput, init.body);
    if (input.dueDate < input.issueDate) throw badRequest("The due date cannot be before the issue date");
    const row = await rpc<Record<string, unknown>>("create_invoice", { p_business_id: b.business.id, p_input: input });
    return ok(invoiceDto(toRow<Invoice>("invoices", row)), 201);
  });

  route("GET", "/invoices/:id", async (m) => ok(invoiceDto(await loadInvoice(await biz("read"), m[1]))));

  route("PATCH", "/invoices/:id", async (m, _q, init) => {
    const b = await biz("write");
    const existing = await loadInvoice(b, m[1]);
    if (existing.status === "paid" || existing.status === "void" || Number(existing.amountPaid) > 0) {
      throw new SupabaseApiError(409, "locked", "Paid, part-paid or void invoices cannot be edited. Duplicate it to make a new draft.");
    }
    const input = parse(InvoiceUpdate, init.body);
    const row = await rpc<Record<string, unknown>>("update_invoice", { p_invoice_id: existing.id, p_input: input });
    return ok(invoiceDto(toRow<Invoice>("invoices", row)));
  });

  const invoiceAction = (action: string, rpcName: string, status = 200) =>
    route("POST", `/invoices/:id/${action}`, async (m) => {
      const b = await biz("write");
      const inv = await loadInvoice(b, m[1]);
      const row = await rpc<Record<string, unknown>>(rpcName, { p_invoice_id: inv.id });
      return ok(invoiceDto(toRow<Invoice>("invoices", row)), status);
    });
  invoiceAction("duplicate", "duplicate_invoice", 201);
  invoiceAction("mark-sent", "mark_invoice_sent");
  invoiceAction("void", "void_invoice");

  route("POST", "/invoices/:id/payments", async (m, _q, init) => {
    const b = await biz("write");
    const inv = await loadInvoice(b, m[1]);
    if (inv.status === "void" || inv.status === "paid") throw new SupabaseApiError(409, "bad_state", "This invoice is already closed.");
    const input = parse(InvoicePaymentInput, init.body);
    const row = await rpc<Record<string, unknown>>("record_invoice_payment", { p_invoice_id: inv.id, p_input: input });
    return ok(invoiceDto(toRow<Invoice>("invoices", row)));
  });

  // --- vehicles and journeys
  route("GET", "/vehicles", async () => {
    const b = await biz("read");
    const rows = await pages<Record<string, unknown>>(() =>
      sb.from("vehicles").select("*").eq("business_id", b.business.id).order("created_at").order("id"));
    return ok(rows.map((v) => vehicleDto(toRow<Vehicle>("vehicles", v))));
  });

  route("POST", "/vehicles", async (_m, _q, init) => {
    const b = await biz("write");
    const input = parse(VehicleInput, init.body);
    const row = await run<Record<string, unknown>>(
      sb.from("vehicles").insert({ ...toColumns(input), business_id: b.business.id }).select("*").single() as never,
    );
    return ok(vehicleDto(toRow<Vehicle>("vehicles", row)), 201);
  });

  route("PATCH", "/vehicles/:id", async (m, _q, init) => {
    const b = await biz("write");
    const input = parse(VehicleUpdate, init.body);
    const row = await run<Record<string, unknown> | null>(
      sb.from("vehicles").update(toColumns(input)).eq("id", id(m[1])).eq("business_id", b.business.id).select("*").maybeSingle() as never,
    );
    if (!row) throw notFound("Vehicle");
    return ok(vehicleDto(toRow<Vehicle>("vehicles", row)));
  });

  route("GET", "/journeys", async (_m, q) => {
    const b = await biz("read");
    const r = taxYearFilter(q);
    const vehicleId = str(q, "vehicleId");
    const rows = await pages<Record<string, unknown>>(() => {
      let s = sb.from("mileage_logs").select("*").eq("business_id", b.business.id).is("deleted_at", null);
      if (r) s = s.gte("date", r.from).lte("date", r.to);
      if (vehicleId) s = s.eq("vehicle_id", vehicleId);
      return s.order("date", { ascending: false }).order("created_at", { ascending: false }).order("id");
    }, 2000);
    return ok(rows.map((j) => journeyDto(toRow<Mileage>("mileage_logs", j))));
  });

  route("POST", "/journeys", async (_m, _q, init) => {
    const b = await biz("write");
    const input = parse(JourneyInput, init.body);
    const byRef = async () => {
      const found = await run<Record<string, unknown>[]>(
        sb.from("mileage_logs").select("*").eq("business_id", b.business.id).eq("client_ref", input.clientRef ?? "").limit(1) as never,
      );
      return found?.[0] ? journeyDto(toRow<Mileage>("mileage_logs", found[0])) : null;
    };
    if (input.clientRef) {
      const existing = await byRef();
      if (existing) return ok(existing, 200);
    }
    const miles = input.miles ?? Math.round(((input.odometerEnd ?? 0) - (input.odometerStart ?? 0)) * 10) / 10;
    if (miles <= 0 || miles > 5000) throw badRequest("A single journey must be between 0 and 5,000 miles");
    const { data, error } = await sb
      .from("mileage_logs")
      .insert({
        business_id: b.business.id,
        date: input.date,
        purpose: input.purpose,
        miles,
        vehicle_id: input.vehicleId ?? null,
        is_business: input.isBusiness,
        start_location: input.startLocation ?? null,
        end_location: input.endLocation ?? null,
        odometer_start: input.odometerStart ?? null,
        odometer_end: input.odometerEnd ?? null,
        notes: input.notes ?? null,
        client_ref: input.clientRef ?? null,
      })
      .select("*")
      .single();
    if (error) {
      if (error.code === "23505" && input.clientRef) {
        const existing = await byRef();
        if (existing) return ok(existing, 200);
      }
      throw fromPostgrest(error);
    }
    return ok(journeyDto(toRow<Mileage>("mileage_logs", data)), 201);
  });

  route("DELETE", "/journeys/:id", async (m) => {
    const b = await biz("write");
    const row = await run<Record<string, unknown> | null>(
      sb.from("mileage_logs").update({ deleted_at: new Date().toISOString() })
        .eq("id", id(m[1])).eq("business_id", b.business.id).is("deleted_at", null).select("id").maybeSingle() as never,
    );
    if (!row) throw notFound("Journey");
    return ok(undefined, 204);
  });

  // --- delivery platform statements
  route("GET", "/platform-earnings", async () => {
    const b = await biz("read");
    const rows = await pages<Record<string, unknown>>(() =>
      sb.from("platform_earnings").select("*").eq("business_id", b.business.id).is("deleted_at", null)
        .order("period_end", { ascending: false }).order("created_at", { ascending: false }).order("id"));
    return ok(rows.map((p) => platformDto(toRow<PlatformEarning>("platform_earnings", p))));
  });

  route("POST", "/platform-earnings", async (_m, q, init) => {
    const b = await biz("write");
    const input = parse(PlatformEarningInput, init.body);
    const res = await rpc<{ created: boolean; earning: Record<string, unknown> }>("create_platform_earning", {
      p_business_id: b.business.id,
      p_input: { ...input, confirmDuplicate: q.get("confirmDuplicate") === "true" },
    });
    return ok(platformDto(toRow<PlatformEarning>("platform_earnings", res.earning)), res.created ? 201 : 200);
  });

  route("GET", "/platform-earnings/:id/matches", async (m) => {
    const b = await biz("read");
    const earning = await loadEarning(b, m[1]);
    const rows = await rpc<Record<string, unknown>[]>("platform_payout_matches", { p_earning_id: earning.id });
    return ok(rows.map((t) => transactionDto(toRow("accounting_transactions", t))));
  });

  route("POST", "/platform-earnings/:id/reconcile", async (m, _q, init) => {
    const b = await biz("write");
    const { transactionId, force } = parse(z.object({ transactionId: z.string().uuid(), force: z.boolean().optional() }), init.body);
    const earning = await loadEarning(b, m[1]);
    const row = await rpc<Record<string, unknown>>("reconcile_platform_payout", {
      p_earning_id: earning.id,
      p_transaction_id: transactionId,
      p_force: Boolean(force),
    });
    return ok(platformDto(toRow<PlatformEarning>("platform_earnings", row)));
  });

  route("POST", "/platform-earnings/:id/unreconcile", async (m) => {
    const b = await biz("write");
    const earning = await loadEarning(b, m[1]);
    const row = await rpc<Record<string, unknown>>("unreconcile_platform_payout", { p_earning_id: earning.id });
    return ok(platformDto(toRow<PlatformEarning>("platform_earnings", row)));
  });

  route("DELETE", "/platform-earnings/:id", async (m) => {
    const b = await biz("write");
    const earning = await loadEarning(b, m[1]);
    if (earning.reconciledTransactionId) throw badRequest("Unmatch the bank deposit before deleting this statement.");
    await run(sb.from("platform_earnings").update({ deleted_at: new Date().toISOString() }).eq("id", earning.id) as never);
    return ok(undefined, 204);
  });

  // --- recurring income and expenses
  const ruleRow = (r: Record<string, unknown>) => {
    const row = plain(toRow("recurring_rules", r));
    return { ...row, amount: Number(row.amount) };
  };
  route("GET", "/recurring", async () => {
    const b = await biz("read");
    const rows = await pages<Record<string, unknown>>(() =>
      sb.from("recurring_rules").select("*").eq("business_id", b.business.id).order("created_at").order("id"));
    return ok(rows.map(ruleRow));
  });

  route("POST", "/recurring", async (_m, _q, init) => {
    const b = await biz("write");
    const input = parse(RecurringInput, init.body);
    const row = await run<Record<string, unknown>>(
      sb.from("recurring_rules")
        .insert({ ...toColumns(input), end_date: input.endDate ?? null, contact_id: input.contactId ?? null, business_id: b.business.id })
        .select("*").single() as never,
    );
    return ok(ruleRow(row), 201);
  });

  route("PATCH", "/recurring/:id", async (m, _q, init) => {
    const b = await biz("write");
    const { active } = parse(z.object({ active: z.boolean() }), init.body);
    const row = await run<Record<string, unknown> | null>(
      sb.from("recurring_rules").update({ active }).eq("id", id(m[1])).eq("business_id", b.business.id).select("*").maybeSingle() as never,
    );
    if (!row) throw notFound("Recurring item");
    return ok(ruleRow(row));
  });

  route("POST", "/recurring/run", async () => {
    const b = await biz("write");
    const rows = await rpc<Record<string, unknown>[]>("run_recurring", { p_business_id: b.business.id });
    return ok({ created: rows.map((t) => transactionDto(toRow("accounting_transactions", t))) });
  });

  // --- reports and the assistant ("reports" Edge Function; read-only)
  const report = (path: string, sub: string) =>
    route("GET", path, async (_m, q) => {
      await biz("read");
      return fnJson("reports", sub, { query: q.toString() });
    });
  report("/dashboard/summary", "/dashboard");
  report("/reports/profit-and-loss", "/profit-and-loss");
  report("/reports/cash-flow", "/cash-flow");
  report("/reports/tax-summary", "/tax-summary");
  report("/mileage/summary", "/mileage-summary");
  report("/dashboard", "/legacy/dashboard");
  report("/mileage", "/legacy/mileage");
  // The original journey endpoint (no vehicle; the claim is worked out per vehicle in /mileage/summary).
  route("POST", "/mileage", async (_m, _q, init) => {
    const b = await biz("write");
    const parsed = LegacyJourney.safeParse(init.body);
    if (!parsed.success) throw badRequest(parsed.error.message);
    if (!(parsed.data.miles > 0 && parsed.data.miles <= 5000)) throw badRequest("Miles must be between 0 and 5,000");
    const data = await run<Record<string, unknown>>(
      sb.from("mileage_logs").insert({ business_id: b.business.id, date: parsed.data.date, purpose: parsed.data.purpose, miles: parsed.data.miles }).select("*").single() as never,
    );
    const m = toRow<Mileage>("mileage_logs", data);
    return ok({ id: m.id, date: m.date, purpose: m.purpose, miles: Number(m.miles), rate: 0, amount: 0, taxYear: m.taxYear }, 201);
  });
  route("GET", "/self-assessment/:taxYear", async (m) => {
    await biz("read");
    return fnJson("reports", `/legacy/self-assessment/${encodeURIComponent(m[1])}`);
  });

  route("POST", "/assistant/ask", async (_m, _q, init) => {
    await biz("read");
    return fnJson("reports", "/assistant", { body: init.body ?? {} });
  });

  // ------------------------------------------------------------- dispatch

  async function call<T>(path: string, init: ApiRequest = {}): Promise<ApiResult<T>> {
    const url = new URL(path, "http://lecova.invalid");
    const method = (init.method ?? (init.body !== undefined || init.form || init.upload ? "POST" : "GET")).toUpperCase();
    let pathMatched = false;
    for (const [m, re, handler] of routes) {
      const match = re.exec(url.pathname);
      if (!match) continue;
      pathMatched = true;
      if (m !== method) continue;
      return (await handler(match, url.searchParams, init)) as ApiResult<T>;
    }
    if (pathMatched) throw new SupabaseApiError(405, "method_not_allowed", "Method not allowed");
    throw new SupabaseApiError(404, "not_found", "Not found");
  }

  return {
    call,
    async request<T>(path: string, init?: ApiRequest) {
      return (await call<T>(path, init)).body;
    },
    async file(path: string) {
      const url = new URL(path, "http://lecova.invalid");
      const doc = /^\/documents\/([^/]+)\/file$/.exec(url.pathname);
      if (doc) {
        const d = await loadDoc(await biz("read"), doc[1]);
        return { blob: await download(d.storageKey), filename: d.filename };
      }
      const pdf = /^\/invoices\/([^/]+)\/pdf$/.exec(url.pathname);
      const statement = /^\/imports\/([^/]+)\/export$/.exec(url.pathname);
      const exp = /^\/exports\/([a-z-]+)$/.exec(url.pathname);
      let res: Response;
      await biz("read");
      if (pdf) res = await fn("exports", `/invoices/${id(pdf[1])}/pdf`);
      else if (statement) res = await fn("exports", `/imports/${id(statement[1])}`, { query: url.searchParams.toString() });
      else if (exp) res = await fn("exports", `/${exp[1]}`, { query: url.searchParams.toString() });
      else throw new SupabaseApiError(404, "not_found", "Not found");
      return { blob: await res.blob(), filename: filenameOf(res) };
    },
    reset() {
      members.clear();
    },
  };
}
