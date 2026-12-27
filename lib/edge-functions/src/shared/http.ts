import { optionalEnv } from "./env";

export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export const badRequest = (message: string) => new HttpError(400, "bad_request", message);

/**
 * CORS. Requests carry a bearer token, never cookies, so a wildcard is safe
 * for local development. Set ALLOWED_ORIGINS (comma separated) on the hosted
 * project to limit which websites may call the functions.
 */
export function corsHeaders(req: Request): Record<string, string> {
  const allowed = (optionalEnv("ALLOWED_ORIGINS") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.get("origin") ?? "";
  const allowOrigin = allowed.length === 0 ? "*" : allowed.includes(origin) ? origin : allowed[0];
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-business-id",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Max-Age": "600",
    // Lets the web app read the download's file name.
    "Access-Control-Expose-Headers": "Content-Disposition",
    Vary: "Origin",
  };
}

export function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" },
  });
}

/** Wraps a handler: answers CORS preflight and turns errors into the API server's error shape. */
export function serveWith(handler: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
    try {
      return await handler(req);
    } catch (err) {
      if (err instanceof HttpError) return json(req, err.status, { error: err.code, message: err.message, details: err.details });
      // Never echo internal errors: they can contain SQL or keys.
      console.error("unhandled", err instanceof Error ? err.message : err);
      return json(req, 500, { error: "server_error", message: "Something went wrong. Please try again." });
    }
  };
}

export function bearerToken(req: Request): string | undefined {
  const m = /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") ?? "");
  return m?.[1];
}

/** Constant-time comparison, so a wrong key cannot be guessed byte by byte from timings. */
export function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
