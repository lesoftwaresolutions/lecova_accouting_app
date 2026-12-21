import type { NextFunction, Request, Response } from "express";
import { ZodError, type ZodTypeAny, type z } from "zod";
import { logger } from "./logger";

export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new HttpError(400, "bad_request", message, details);
export const notFound = (what = "Record") => new HttpError(404, "not_found", `${what} not found`);
export const forbidden = (message = "You do not have permission to do that") =>
  new HttpError(403, "forbidden", message);

export function parse<T extends ZodTypeAny>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new HttpError(400, "validation_error", "Some details need attention", result.error.flatten());
  }
  return result.data;
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.code, message: err.message, details: err.details });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({ error: "validation_error", message: "Some details need attention", details: err.flatten() });
    return;
  }
  const e = err as { type?: string; status?: number; code?: string };
  if (e?.type === "entity.too.large") {
    res.status(413).json({ error: "too_large", message: "The request is too large." });
    return;
  }
  if (e?.type === "entity.parse.failed") {
    res.status(400).json({ error: "bad_json", message: "The request body is not valid JSON." });
    return;
  }
  if (e?.code === "LIMIT_FILE_SIZE") {
    res.status(413).json({ error: "file_too_large", message: "The file is too large." });
    return;
  }
  logger.error({ err, path: req.path }, "Unhandled error");
  res.status(500).json({ error: "server_error", message: "Something went wrong. Nothing was saved twice; please try again." });
}

export function paramId(req: Request, name = "id"): string {
  const value = req.params[name];
  if (typeof value !== "string" || !/^[0-9a-f-]{36}$/i.test(value)) throw notFound();
  return value;
}

export function queryString(req: Request, name: string): string | undefined {
  const value = req.query[name];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function queryDate(req: Request, name: string): string | undefined {
  const value = queryString(req, name);
  if (value === undefined) return undefined;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw badRequest(`${name} must be YYYY-MM-DD`);
  return value;
}
