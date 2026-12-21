/**
 * Sign-in for the web app, behind one small interface so the screens work the
 * same with either backend:
 *   - Supabase Auth, when VITE_DATA_BACKEND=supabase (the LECOVA Supabase project);
 *   - Firebase Authentication otherwise (the current beta), unchanged.
 * Only public client settings are used here (the Supabase anon key and the
 * Firebase web config). Access is enforced by the database and the API.
 */
import {
  createUserWithEmailAndPassword,
  onIdTokenChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
} from 'firebase/auth';
import type { SupabaseClient } from '@supabase/supabase-js';
import { firebaseAuth, firebaseConfigured } from './firebase';
import { supabase, supabaseConfigured, useSupabaseBackend } from './supabase';

export interface AuthUser {
  id: string;
  email: string | null;
  emailVerified: boolean;
}

export type AuthEvent = 'changed' | 'password_recovery';

export interface AuthBackend {
  kind: 'firebase' | 'supabase';
  configured: boolean;
  onChange(cb: (user: AuthUser | null, event: AuthEvent) => void): () => void;
  /** Bearer token for the API server (Firebase only; the Supabase client sends its own). */
  token(): Promise<string | null>;
  signIn(email: string, password: string): Promise<void>;
  /** 'signed_in' if the account is usable now, 'check_email' if a confirmation link was sent first. */
  signUp(email: string, password: string): Promise<'signed_in' | 'check_email'>;
  sendPasswordReset(email: string): Promise<void>;
  resendVerification(email: string | null): Promise<void>;
  /** Re-read the account, e.g. after the person confirmed their email. */
  reload(): Promise<void>;
  setNewPassword(password: string): Promise<void>;
  signOut(): Promise<void>;
  message(err: unknown): string;
}

const appUrl = () => `${window.location.origin}${import.meta.env.BASE_URL}`;

function firebaseBackend(): AuthBackend {
  const auth = firebaseAuth();
  const toUser = (u: { uid: string; email: string | null; emailVerified: boolean } | null): AuthUser | null =>
    u ? { id: u.uid, email: u.email, emailVerified: u.emailVerified } : null;
  return {
    kind: 'firebase',
    configured: firebaseConfigured,
    onChange(cb) {
      if (!auth) return () => undefined;
      return onIdTokenChanged(auth, (u) => cb(toUser(u), 'changed'));
    },
    token: async () => (auth?.currentUser ? auth.currentUser.getIdToken() : null),
    async signIn(email, password) {
      await signInWithEmailAndPassword(auth!, email, password);
    },
    async signUp(email, password) {
      const cred = await createUserWithEmailAndPassword(auth!, email, password);
      await sendEmailVerification(cred.user);
      return 'signed_in';
    },
    async sendPasswordReset(email) {
      await sendPasswordResetEmail(auth!, email);
    },
    async resendVerification() {
      if (auth?.currentUser) await sendEmailVerification(auth.currentUser);
    },
    async reload() {
      await auth?.currentUser?.reload();
      await auth?.currentUser?.getIdToken(true);
    },
    async setNewPassword() {
      throw new Error('Use the link in the reset email.');
    },
    async signOut() {
      if (auth) await fbSignOut(auth);
    },
    message(e) {
      const code = (e as { code?: string })?.code ?? '';
      if (code.includes('invalid-credential') || code.includes('wrong-password') || code.includes('user-not-found')) return 'That email and password do not match an account.';
      if (code.includes('email-already-in-use')) return 'There is already an account for this email. Sign in instead.';
      if (code.includes('weak-password')) return 'Choose a password of at least 8 characters.';
      if (code.includes('too-many-requests')) return 'Too many attempts. Please wait a few minutes and try again.';
      if (code.includes('network')) return 'You appear to be offline. Check your connection.';
      return e instanceof Error ? e.message : 'Something went wrong.';
    },
  };
}

function supabaseBackend(sb: SupabaseClient | null): AuthBackend {
  const toUser = (u: { id: string; email?: string | null; email_confirmed_at?: string | null } | null | undefined): AuthUser | null =>
    u ? { id: u.id, email: u.email ?? null, emailVerified: Boolean(u.email_confirmed_at) } : null;
  const check = (error: unknown) => {
    if (error) throw error;
  };
  return {
    kind: 'supabase',
    configured: supabaseConfigured,
    onChange(cb) {
      if (!sb) return () => undefined;
      const { data } = sb.auth.onAuthStateChange((event, session) => {
        // Deferred: Supabase asks that no other auth calls run inside this callback.
        setTimeout(() => cb(toUser(session?.user), event === 'PASSWORD_RECOVERY' ? 'password_recovery' : 'changed'), 0);
      });
      return () => data.subscription.unsubscribe();
    },
    token: async () => null,
    async signIn(email, password) {
      const { error } = await sb!.auth.signInWithPassword({ email, password });
      check(error);
    },
    async signUp(email, password) {
      const { data, error } = await sb!.auth.signUp({ email, password, options: { emailRedirectTo: appUrl() } });
      check(error);
      return data.session ? 'signed_in' : 'check_email';
    },
    async sendPasswordReset(email) {
      const { error } = await sb!.auth.resetPasswordForEmail(email, { redirectTo: appUrl() });
      check(error);
    },
    async resendVerification(email) {
      if (!email) return;
      const { error } = await sb!.auth.resend({ type: 'signup', email, options: { emailRedirectTo: appUrl() } });
      check(error);
    },
    async reload() {
      await sb!.auth.refreshSession();
    },
    async setNewPassword(password) {
      const { error } = await sb!.auth.updateUser({ password });
      check(error);
    },
    async signOut() {
      await sb?.auth.signOut();
    },
    message(e) {
      const err = e as { code?: string; status?: number; message?: string };
      const code = err?.code ?? '';
      const text = err?.message ?? '';
      if (code === 'invalid_credentials') return 'That email and password do not match an account.';
      if (code === 'email_not_confirmed') return 'Please confirm your email address using the link we sent you, then sign in.';
      if (code === 'user_already_exists' || code === 'email_exists') return 'There is already an account for this email. Sign in instead.';
      if (code === 'weak_password') return 'Choose a password of at least 8 characters.';
      if (code === 'same_password') return 'Choose a password different from your current one.';
      if (code === 'over_request_rate_limit' || code === 'over_email_send_rate_limit' || err?.status === 429) return 'Too many attempts. Please wait a few minutes and try again.';
      if (/invite-only beta/i.test(text)) return text;
      if (/fetch|network/i.test(text)) return 'You appear to be offline. Check your connection.';
      return text || 'Something went wrong.';
    },
  };
}

export const authBackend: AuthBackend = useSupabaseBackend ? supabaseBackend(supabase) : firebaseBackend();
