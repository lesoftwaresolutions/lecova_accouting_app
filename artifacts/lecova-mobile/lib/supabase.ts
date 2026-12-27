import { AppState, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { chunkedStorage } from '@/lib/chunked-store';

/**
 * The LECOVA Supabase project: the app's only backend (Auth, database,
 * Storage, Edge Functions).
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
export const supabaseConfigured = /^https?:\/\//.test(supabaseUrl) && supabaseAnonKey.length > 0;

// Supabase's client needs a complete URL implementation on React Native.
if (Platform.OS !== 'web') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('react-native-url-polyfill/auto');
}

// The session is split into pieces small enough for SecureStore (see chunked-store.ts).
const secureStorage = chunkedStorage(SecureStore);

export const supabase: SupabaseClient | null = supabaseConfigured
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
