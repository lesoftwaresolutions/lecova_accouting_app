/**
 * "cleanup-uploads" Edge Function: removes files in the private "documents"
 * bucket that were uploaded but never registered as a document (for example
 * an upload abandoned half way). Only files older than the age given (default
 * 7 days, never less than 1 day) are considered, and never a file that has a
 * document record, so nothing a user can see is removed.
 *
 * Only the project's service-role key may call it (from a scheduled job). The
 * platform JWT check is off for this function because the key is compared in
 * code; any other caller gets 401.
 *
 *   POST /cleanup-uploads  {"olderThanDays": 7, "limit": 500, "dryRun": true}
 */
import { createClient } from "@supabase/supabase-js";
import { env } from "./shared/env";
import { HttpError, bearerToken, json, safeEqual, serveWith } from "./shared/http";

export const handler = serveWith(async (req) => {
  if (req.method !== "POST") throw new HttpError(405, "method_not_allowed", "Use POST.");
  const serviceKey = env("SUPABASE_SERVICE_ROLE_KEY");
  const token = bearerToken(req) ?? "";
  if (!safeEqual(token, serviceKey)) throw new HttpError(401, "unauthenticated", "Not allowed.");

  let body: { olderThanDays?: unknown; limit?: unknown; dryRun?: unknown } = {};
  const text = await req.text();
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      throw new HttpError(400, "bad_json", "The request body is not valid JSON.");
    }
  }
  const days = body.olderThanDays === undefined ? 7 : Number(body.olderThanDays);
  const limit = body.limit === undefined ? 500 : Number(body.limit);
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new HttpError(400, "bad_request", "olderThanDays must be a whole number from 1 to 3650.");
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new HttpError(400, "bad_request", "limit must be a whole number from 1 to 1000.");
  const dryRun = body.dryRun === true;

  const admin = createClient(env("SUPABASE_URL"), serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await admin.rpc("orphaned_document_uploads", { p_older_than: `${days} days`, p_limit: limit });
  if (error) {
    console.error("orphan lookup failed", error.code, error.message);
    throw new HttpError(500, "server_error", "Could not list orphaned uploads.");
  }
  const paths = ((data ?? []) as unknown[]).filter((p): p is string => typeof p === "string" && p.length > 0);
  if (dryRun || paths.length === 0) return json(req, 200, { dryRun, found: paths.length, removed: 0 });

  let removed = 0;
  for (let i = 0; i < paths.length; i += 100) {
    const { data: gone, error: rmError } = await admin.storage.from("documents").remove(paths.slice(i, i + 100));
    if (rmError) {
      console.error("remove failed", rmError.message);
      throw new HttpError(500, "server_error", "Some files could not be removed; run again later.", { removed });
    }
    removed += gone?.length ?? 0;
  }
  // Counts only: file names include business ids and are not logged.
  console.log("cleanup-uploads", { found: paths.length, removed });
  return json(req, 200, { dryRun, found: paths.length, removed });
});
