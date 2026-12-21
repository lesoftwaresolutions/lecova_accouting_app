import { AppState, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { chunkedStorage } from '@/lib/chunked-store';

/**
 * The LECOVA Supabase project, used when EXPO_PUBLIC_DATA_BACKEND=supabase.
 *
 * EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY are public client
 * values: the anon key only allows what Row Level Security lets a signed-in
 * user do. The service-role key must never be put in the app.
 *
 * Only the sign-in session is kept on the phone, in the system keychain /
 * keystore (expo-secure-store, included in Expo Go). No financial data is
 * stored on the device: records stay in the in-memory query cache.
 */
export const supabaseUrl = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
export const supabaseAnonKey = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '').trim();
/** Asked for in the build. A build that asks but lacks the settings shows "not configured"; it never falls back to Firestore. */
export const supabaseMode = process.env.EXPO_PUBLIC_DATA_BACKEND === 'supabase';
export const supabaseConfigured = /^https?:\/\//.test(supabaseUrl) && supabaseAnonKey.length > 0;

// Supabase's client needs a complete URL implementation on React Native. Loaded
// only in Supabase mode, so the Firestore and API-server modes run exactly as before.
if (supabaseMode && Platform.OS !== 'web') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('react-native-url-polyfill/auto');
}

// The session is split into pieces small enough for SecureStore (see chunked-store.ts).
const secureStorage = chunkedStorage(SecureStore);

export const supabase: SupabaseClient | null = supabaseMode && supabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        // Web export: the browser's own storage, as the web app does.
        storage: Platform.OS === 'web' ? undefined : secureStorage,
        storageKey: 'lecova.auth',
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: Platform.OS === 'web',
      },
    })
  : null;

// Refresh the session only while the app is open (Supabase's advice for React Native).
if (supabase && Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });
}
