import { Platform } from 'react-native';
import { auth } from '@/lib/firebase';

/**
 * Shared LECOVA API (the same PostgreSQL-backed service the web app uses).
 *
 * The mobile app only uses it when EXPO_PUBLIC_DATA_BACKEND=api and
 * EXPO_PUBLIC_API_URL are set. Otherwise it keeps the original Firestore
 * storage, so existing beta testers are unaffected until their records have
 * been migrated (which needs the owner's approval).
 *
 * Nothing financial is written to device storage: responses live only in the
 * in-memory react-query cache and are gone when the app closes.
 */
const rawBase = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');
export const API_BASE = rawBase ? (rawBase.endsWith('/api') ? rawBase : `${rawBase}/api`) : '';
export const apiMode = process.env.EXPO_PUBLIC_DATA_BACKEND === 'api' && API_BASE.length > 0;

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

let businessId: string | null = null;
export function setApiBusiness(id: string | null) {
  businessId = id;
}

async function authHeaders(): Promise<Record<string, string>> {
  const user = auth?.currentUser;
  if (!user) throw new ApiError(401, 'unauthenticated', 'Please sign in again.');
  const headers: Record<string, string> = { Authorization: `Bearer ${await user.getIdToken()}` };
  if (businessId) headers['X-Business-Id'] = businessId;
  return headers;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Calls the API. GETs, and writes that carry a clientRef (so the server
 * ignores repeats), are retried on network failure: a flaky mobile
 * connection never creates duplicate records.
 */
export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; form?: FormData; idempotent?: boolean } = {},
): Promise<T> {
  const method = init.method ?? (init.body !== undefined || init.form ? 'POST' : 'GET');
  const retryable = method === 'GET' || init.idempotent === true;
  let lastError: unknown;
  for (let attempt = 0; attempt < (retryable ? 3 : 1); attempt++) {
    try {
      const headers = await authHeaders();
      let body: BodyInit | undefined;
      if (init.form) body = init.form;
      else if (init.body !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(init.body);
      }
      const res = await fetch(`${API_BASE}${path}`, { method, headers, body });
      if (!res.ok) {
        let payload: { error?: string; message?: string; details?: unknown } = {};
        try {
          payload = await res.json();
        } catch {
          /* not JSON */
        }
        const err = new ApiError(res.status, payload.error ?? 'error', payload.message ?? `Request failed (${res.status}).`, payload.details);
        if (res.status >= 500 && retryable && attempt < 2) {
          lastError = err;
          await sleep(600 * (attempt + 1));
          continue;
        }
        throw err;
      }
      if (res.status === 204) return undefined as T;
      return (await res.json()) as T;
    } catch (error) {
      if (error instanceof ApiError) throw error;
      lastError = error;
      if (!retryable || attempt === 2) break;
      await sleep(600 * (attempt + 1));
    }
  }
  throw lastError instanceof Error
    ? new ApiError(0, 'network', 'Could not reach LECOVA. Check your connection and try again.')
    : new ApiError(0, 'network', 'Could not reach LECOVA.');
}

export function newClientRef(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** A file picked from the camera, photo library or files app, as React Native's FormData expects. */
export interface PickedFile {
  uri: string;
  name: string;
  type: string;
}

export async function uploadFile<T>(path: string, file: PickedFile, fields: Record<string, string> = {}): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (Platform.OS === 'web') {
    // Web build: turn the picked file back into a Blob.
    const blob = await (await fetch(file.uri)).blob();
    form.append('file', blob, file.name);
  } else {
    form.append('file', file as unknown as Blob);
  }
  return api<T>(path, { form });
}
