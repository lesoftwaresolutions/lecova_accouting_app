/**
 * Errors in the API server's format: { status, code, message, details }.
 * Database rules raise them as PT<status> with the code in the hint (see
 * private.fail); other PostgREST and Postgres errors are translated here.
 */
export class SupabaseApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) => new SupabaseApiError(400, "bad_request", message, details);
export const notFound = (what = "Record") => new SupabaseApiError(404, "not_found", `${what} not found`);
export const serverError = () =>
  new SupabaseApiError(500, "server_error", "Something went wrong. Nothing was saved twice; please try again.");

/** Links to another business's (or a missing) record fail on these foreign keys. */
const LINK_MESSAGES: [RegExp, string][] = [
  [/invoices_client_fk/, "That customer was not found"],
  [/contact_fk/, "That customer or supplier was not found"],
  [/vehicle_fk/, "That vehicle was not found"],
  [/document_fk/, "That document was not found"],
];

export interface PostgrestLikeError {
  code?: string;
  message: string;
  details?: string | null;
  hint?: string | null;
}

const API_400_CODES = new Set(["bad_business", "bad_discount", "bad_request", "limit", "no_file", "rows_incomplete", "validation_error"]);
const TRANSACTION_DUPLICATE = "A record with the same amount and a similar date already exists. Save anyway if this is a separate transaction.";

export function fromPostgrest(error: PostgrestLikeError): SupabaseApiError {
  const code = error.code ?? "";
  const pt = /^PT(\d{3})$/.exec(code);
  if (pt) {
    let details: unknown;
    if (error.details) {
      try {
        details = JSON.parse(error.details);
      } catch {
        details = undefined;
      }
    }
    const status = Number(pt[1]);
    let errorCode = error.hint || (status === 404 ? "not_found" : "error");
    // The API server answers every other 400 as "bad_request"; the database's
    // more specific names (invalid, invalid_link, ...) are kept to itself.
    if (status === 400 && !API_400_CODES.has(errorCode)) errorCode = "bad_request";
    // The API server's transaction duplicate warning repeats itself inside details.
    if (errorCode === "possible_duplicate" && error.message === TRANSACTION_DUPLICATE && details && typeof details === "object") {
      details = { error: errorCode, message: error.message, ...(details as object) };
    }
    return new SupabaseApiError(status, errorCode, error.message, details);
  }
  switch (code) {
    case "42501": // row level security or missing grant
      return new SupabaseApiError(403, "forbidden", "You do not have permission to do that");
    case "23503": {
      const hit = LINK_MESSAGES.find(([re]) => re.test(`${error.message} ${error.details ?? ""}`));
      return badRequest(hit ? hit[1] : "A linked record was not found");
    }
    case "23505":
      return new SupabaseApiError(409, "conflict", "That record already exists.");
    case "23514": // check constraint
    case "22P02": // invalid input syntax
    case "22007": // invalid date
    case "22008":
    case "22003": // numeric out of range
      return new SupabaseApiError(400, "validation_error", "Some details need attention");
    case "PGRST116":
      return new SupabaseApiError(404, "not_found", "Record not found");
    case "PGRST301":
    case "PGRST302":
      return new SupabaseApiError(401, "unauthenticated", "Please sign in to continue.");
  }
  return serverError();
}
