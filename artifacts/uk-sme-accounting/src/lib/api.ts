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

let businessId: string | null = localStorage.getItem('lecova.businessId');

export function setBusinessId(id: string | null) {
  businessId = id;
  if (id) localStorage.setItem('lecova.businessId', id);
  else localStorage.removeItem('lecova.businessId');
}

export function currentBusinessId() {
  return businessId;
}

/**
 * Every request is answered from Supabase by the adapter (lib/supabase-api),
 * with the same paths and responses the old API server had, so the screens
 * did not change.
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

function unconfigured(): never {
  throw new ApiError(0, 'unconfigured', 'This build has no Supabase settings.');
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  if (!supabaseApi) unconfigured();
  try {
    return await supabaseApi.request<T>(path, init);
  } catch (e) {
    throw toApiError(e);
  }
}

/** Fetches an authenticated file (PDF, CSV, receipt image) as a Blob. */
export async function apiBlob(path: string): Promise<Blob> {
  if (!supabaseApi) unconfigured();
  try {
    return (await supabaseApi.file(path)).blob;
  } catch (e) {
    throw toApiError(e);
  }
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
