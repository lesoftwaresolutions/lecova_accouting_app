import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "./env";
import { HttpError, bearerToken } from "./http";

/**
 * A Supabase client that acts as the caller: every query runs with their
 * token, so Row Level Security applies. Also confirms the token belongs to a
 * real, current user who has beta access.
 */
export async function userClient(req: Request): Promise<{ sb: SupabaseClient; userId: string }> {
  const token = bearerToken(req);
  if (!token) throw new HttpError(401, "unauthenticated", "Please sign in to continue.");
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await sb.auth.getUser(token);
  if (error || !data.user) throw new HttpError(401, "unauthenticated", "Your session has expired. Please sign in again.");
  const access = await sb.rpc("my_access");
  if (access.error) throw new HttpError(500, "server_error", "Could not check your access. Please try again.");
  const a = access.data as { emailConfirmed?: boolean; hasAccess?: boolean } | null;
  if (!a?.emailConfirmed) throw new HttpError(403, "email_not_confirmed", "Please confirm your email address first.");
  if (!a.hasAccess) throw new HttpError(403, "not_invited", "LECOVA is in an invite-only beta and this account does not have access.");
  return { sb, userId: data.user.id };
}
