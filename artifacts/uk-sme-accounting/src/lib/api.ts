import { setAuthTokenGetter } from '@workspace/api-client-react';
import { createSupabaseApi, SupabaseApiError } from '@workspace/supabase-api';
import { readReceipt, readStatement } from './document-reader';
import { supabase, supabaseAnonKey, supabaseUrl } from './supabase';

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

type TokenGetter = () => Promise<string | null>;
let getToken: TokenGetter = async () => null;
let devEmail: string | null = null;
let businessId: string | null = localStorage.getItem('lecova.businessId');

export function configureApi(opts: { getToken: TokenGetter; devEmail?: string | null }) {
  getToken = opts.getToken;
  devEmail = opts.devEmail ?? null;
  // The generated client (used by older screens) shares the same token.
  setAuthTokenGetter(() => getToken());
}

export function setBusinessId(id: string | null) {
  businessId = id;
  if (id) localStorage.setItem('lecova.businessId', id);
  else localStorage.removeItem('lecova.businessId');
}

export function currentBusinessId() {
  return businessId;
}

const apiBase = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/api`.replace(/^\/+/, '/');

async function headers(extra?: HeadersInit): Promise<Headers> {
  const h = new Headers(extra);
  const token = await getToken();
  if (token) h.set('Authorization', `Bearer ${token}`);
  else if (devEmail) h.set('X-Dev-User-Email', devEmail);
  if (businessId) h.set('X-Business-Id', businessId);
  return h;
}

async function toError(res: Response): Promise<ApiError> {
  let body: { error?: string; message?: string; details?: unknown } = {};
  try {
    body = await res.json();
  } catch {
    /* not JSON */
  }
  const fallback = res.status === 429 ? 'Too many requests. Please wait a moment.' : `Request failed (${res.status})`;
  return new ApiError(res.status, body.error ?? 'error', body.message ?? fallback, body.details);
}

/**
 * With VITE_DATA_BACKEND=supabase, the same paths are answered from Supabase
 * (lib/supabase-api) instead of the API server, with the same responses.
 */
const supabaseApi = supabase
  ? createSupabaseApi({
      supabase,
      url: supabaseUrl,
      anonKey: supabaseAnonKey,
      businessId: () => businessId,
      reader: {
        readReceipt: (bytes, filename, kind) => readReceipt(new File([bytes as BlobPart], filename), kind),
        readStatement: (bytes, filename) => readStatement(new File([bytes as BlobPart], filename)),
      },
    })
  : null;

export function resetApiCache() {
  supabaseApi?.reset();
}

function toApiError(e: unknown): unknown {
  if (e instanceof SupabaseApiError) return new ApiError(e.status, e.code, e.message, e.details);
  return e;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  if (supabaseApi) {
    try {
      return await supabaseApi.request<T>(path, init);
    } catch (e) {
      throw toApiError(e);
    }
  }
  const h = await headers();
  let body: BodyInit | undefined;
  if (init.form) body = init.form;
  else if (init.body !== undefined) {
    h.set('Content-Type', 'application/json');
    body = JSON.stringify(init.body);
  }
  const res = await fetch(`${apiBase}${path}`, { method: init.method ?? (body ? 'POST' : 'GET'), headers: h, body });
  if (!res.ok) throw await toError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Fetches an authenticated file (PDF, CSV, receipt image) as a Blob. */
export async function apiBlob(path: string): Promise<Blob> {
  if (supabaseApi) {
    try {
      return (await supabaseApi.file(path)).blob;
    } catch (e) {
      throw toApiError(e);
    }
  }
  const res = await fetch(`${apiBase}${path}`, { headers: await headers() });
  if (!res.ok) throw await toError(res);
  return res.blob();
}

export async function downloadFile(path: string, filename: string) {
  const blob = await apiBlob(path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function openFile(path: string) {
  const blob = await apiBlob(path);
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function newClientRef() {
  return crypto.randomUUID();
}
