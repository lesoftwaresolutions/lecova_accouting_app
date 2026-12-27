import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * The LECOVA Supabase project: the web app's only backend (Auth, database,
 * Storage, Edge Functions). VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are public client values: the
 * anon key only gives what Row Level Security allows a signed-in user. The
 * service-role key must never be put in the web app.
 */
const env = import.meta.env;
export const supabaseUrl = String(env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
export const supabaseAnonKey = String(env.VITE_SUPABASE_ANON_KEY ?? '').trim();

export const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase: SupabaseClient | null =
  supabaseConfigured
    ? createClient(supabaseUrl, supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'lecova.auth' },
      })
    : null;
