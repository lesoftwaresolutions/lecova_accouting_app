/**
 * "documents-intake" Edge Function: the server-side check every uploaded file
 * passes before it becomes a document.
 *
 *   POST /documents-intake
 *   {"businessId": "...", "storageKey": "<business id>/<uuid>", "filename": "receipt.jpg", "kind": "receipt"}
 *
 * 1. Signed-in, invited user (as "reports").
 * 2. The file must exist, be uploaded by the caller and not be recorded yet.
 * 3. Its bytes are read and its type identified by content (magic bytes),
 *    never by the name or the type the app declared. A file that is not an
 *    accepted type for this kind of document is DELETED and refused (415).
 * 4. The SHA-256 fingerprint is worked out here, then the check is recorded and
 *    the document created through register_document as the caller (RLS applies).
 * 5. If the business already has the same file, the existing document is
 *    returned and the redundant upload deleted.
 *
 * Reading the file (OCR) then happens on the device; see lib/ocr-engine.
 */
import { createClient } from "@supabase/supabase-js";
import { ACCEPTED_BY_KIND, detectFileType, unsupportedMessage } from "@workspace/doc-parsing";
import { userClient } from "./shared/auth";
import { env } from "./shared/env";
import { HttpError, json, serveWith } from "./shared/http";

const KEY_RE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_BYTES = 15 * 1024 * 1024;

async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const handler = serveWith(async (req) => {
  if (req.method !== "POST") throw new HttpError(405, "method_not_allowed", "Use POST.");
  const { sb, userId } = await userClient(req);

  let body: { businessId?: unknown; storageKey?: unknown; filename?: unknown; kind?: unknown };
  try {
    const text = await req.text();
    if (text.length > 4000) throw new HttpError(413, "too_large", "The request is too large.");
    body = JSON.parse(text);
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, "bad_json", "The request body is not valid JSON.");
  }
  const businessId = typeof body.businessId === "string" ? body.businessId.toLowerCase() : "";
  const storageKey = typeof body.storageKey === "string" ? body.storageKey.toLowerCase() : "";
  const filename = typeof body.filename === "string" && body.filename.trim() ? body.filename.trim().slice(0, 200) : "upload";
  const kind = typeof body.kind === "string" && body.kind ? body.kind : "receipt";
  const match = KEY_RE.exec(storageKey);
  if (!match || match[1] !== businessId) throw new HttpError(400, "invalid_key", "The file must be uploaded to this business's folder.");
  if (!(kind in ACCEPTED_BY_KIND)) throw new HttpError(400, "invalid", "Unknown document type.");

  const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const status = await admin.rpc("upload_status", { p_storage_key: storageKey });
  if (status.error) throw new HttpError(500, "server_error", "Could not check the upload. Please try again.");
  const s = status.data as { exists: boolean; ownerId: string | null; registered: boolean };

  // Reading as the caller also proves they can see this business's files.
  const download = s.exists ? await sb.storage.from("documents").download(storageKey) : null;
  if (!s.exists || !download || download.error || !download.data) throw new HttpError(404, "not_uploaded", "The file was not found in storage. Upload it first.");
  if (s.ownerId !== userId) throw new HttpError(403, "not_uploader", "Only the person who uploaded a file can register it.");
  if (s.registered) throw new HttpError(409, "already_registered", "This upload is already recorded.");

  const bytes = new Uint8Array(await download.data.arrayBuffer());
  const remove = async () => {
    const { error } = await admin.storage.from("documents").remove([storageKey]);
    if (error) console.error("could not remove refused upload", error.message);
  };
  const detected = bytes.length <= MAX_BYTES ? detectFileType(bytes, filename) : null;
  if (!detected || !ACCEPTED_BY_KIND[kind].includes(detected.category)) {
    await remove();
    console.log("documents-intake refused", { kind, size: bytes.length, detected: detected?.mimeType ?? "unknown" });
    throw new HttpError(415, "unsupported_file", unsupportedMessage(kind));
  }

  const sha256 = await sha256Hex(bytes);
  const recorded = await admin.rpc("record_upload_check", {
    p_storage_key: storageKey,
    p_uploaded_by: userId,
    p_sha256: sha256,
    p_mime_type: detected.mimeType,
    p_category: detected.category,
    p_size_bytes: bytes.length,
  });
  if (recorded.error) {
    console.error("record_upload_check failed", recorded.error.code);
    throw new HttpError(500, "server_error", "Could not record the upload check. Please try again.");
  }

  const registered = await sb.rpc("register_document", { p_business_id: businessId, p_input: { storageKey, filename, kind } });
  if (registered.error) {
    const e = registered.error as { code?: string; hint?: string; message: string };
    const statusCode = /^PT\d{3}$/.test(e.code ?? "") ? Number(e.code!.slice(2)) : 500;
    throw new HttpError(statusCode, e.hint ?? "server_error", statusCode === 500 ? "Could not record the document. Please try again." : e.message);
  }
  const result = registered.data as { duplicate: boolean; document: Record<string, unknown> };
  if (result.duplicate) await remove(); // the existing document keeps its own copy
  return json(req, result.duplicate ? 200 : 201, { duplicate: result.duplicate, document: result.document, detected });
});
