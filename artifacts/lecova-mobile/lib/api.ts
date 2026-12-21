import { Platform } from 'react-native';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { createSupabaseApi, SupabaseApiError, blobBytes, type UploadFile } from '@workspace/supabase-api';
import { auth } from '@/lib/firebase';
import { supabase, supabaseAnonKey, supabaseMode, supabaseUrl } from '@/lib/supabase';
import { deviceReader } from '@/lib/document-reader';

/**
 * The shared LECOVA backend (the same records the web app shows), in one of two forms:
 *   - EXPO_PUBLIC_DATA_BACKEND=supabase: the LECOVA Supabase project, through
 *     lib/supabase-api, which gives the same answers as the API server;
 *   - EXPO_PUBLIC_DATA_BACKEND=api with EXPO_PUBLIC_API_URL: the API server.
 * Otherwise the app keeps the original Firestore storage, so existing beta
 * testers are unaffected until their records have been migrated (which
 * needs the owner's approval).
 *
 * Nothing financial is written to device storage: responses live only in the
 * in-memory react-query cache and are gone when the app closes.
 */
const rawBase = (process.env.EXPO_PUBLIC_API_URL ?? '').trim().replace(/\/+$/, '');
export const API_BASE = rawBase ? (rawBase.endsWith('/api') ? rawBase : `${rawBase}/api`) : '';
/** True when the app uses a shared backend (Supabase or the API server) rather than Firestore. */
export const apiMode = supabaseMode || (process.env.EXPO_PUBLIC_DATA_BACKEND === 'api' && API_BASE.length > 0);
export { supabaseMode };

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

const supabaseApi = supabase
  ? createSupabaseApi({ supabase, url: supabaseUrl, anonKey: supabaseAnonKey, businessId: () => businessId, reader: deviceReader })
  : null;

/** Forget cached memberships (after signing out or switching account). */
export function resetApiCache() {
  supabaseApi?.reset();
}

type Init = { method?: string; body?: unknown; form?: FormData; upload?: { fields?: Record<string, string>; file?: UploadFile }; idempotent?: boolean };

/** One request to the Supabase data layer, answering like the API server. */
async function supabaseOnce<T>(path: string, init: Init): Promise<T> {
  try {
    return await supabaseApi!.request<T>(path, { method: init.method, body: init.body, form: init.form, upload: init.upload });
  } catch (e) {
    if (e instanceof SupabaseApiError) throw new ApiError(e.status, e.code, e.message, e.details);
    throw e;
  }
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
export async function api<T>(path: string, init: Init = {}): Promise<T> {
  const method = init.method ?? (init.body !== undefined || init.form || init.upload ? 'POST' : 'GET');
  const retryable = method === 'GET' || init.idempotent === true;
  let lastError: unknown;
  if (supabaseMode && !supabaseApi) throw new ApiError(0, 'unconfigured', 'This build has no Supabase settings.');
  for (let attempt = 0; attempt < (retryable ? 3 : 1); attempt++) {
    if (supabaseApi) {
      try {
        return await supabaseOnce<T>(path, { ...init, method });
      } catch (error) {
        if (error instanceof ApiError && !(error.status >= 500 && retryable && attempt < 2)) throw error;
        lastError = error;
        if (!retryable || attempt === 2) break;
        await sleep(600 * (attempt + 1));
        continue;
      }
    }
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

const MAX_PHOTO_WIDTH = 2200;

/**
 * The picked file as bytes for Supabase Storage. Photos are saved as JPEG at
 * most 2,200 pixels wide (still sharp for a receipt), which keeps uploads
 * quick on mobile data and the free storage allowance in hand.
 */
async function uploadFromPicked(file: PickedFile): Promise<UploadFile> {
  let { uri, name } = file;
  if (Platform.OS !== 'web' && file.type.startsWith('image/')) {
    let image = await ImageManipulator.manipulate(uri).renderAsync();
    if (image.width > MAX_PHOTO_WIDTH) image = await ImageManipulator.manipulate(uri).resize({ width: MAX_PHOTO_WIDTH }).renderAsync();
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
    uri = saved.uri;
    name = name.replace(/\.[^.]*$/, '') + '.jpg';
  }
  if (Platform.OS === 'web') {
    const blob = await (await fetch(uri)).blob();
    return { name, size: blob.size, bytes: () => blobBytes(blob) };
  }
  const f = new File(uri);
  return { name, size: f.size ?? 0, bytes: async () => new Uint8Array(await f.arrayBuffer()) };
}

export async function uploadFile<T>(path: string, file: PickedFile, fields: Record<string, string> = {}): Promise<T> {
  if (supabaseApi) return api<T>(path, { upload: { fields, file: await uploadFromPicked(file) } });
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
