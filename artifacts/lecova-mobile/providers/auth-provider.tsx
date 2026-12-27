import {
  createContext,
  useContext,
  useEffect,
  type ReactNode,
} from 'react';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { BusinessDto, MeDto } from '@workspace/contracts';
import { ApiError, api, resetApiCache, setApiBusiness } from '@/lib/api';
import { supabase } from '@/lib/supabase';

/** The signed-in person (Supabase Auth). */
export interface AppUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
}

/** After sign-up: usable now, or waiting for the person to confirm their email first. */
export type SignUpResult = 'signed_in' | 'check_email';

/** Where a signed-in user stands: invite, email confirmation and business, checked by the backend. */
export type AccountStatus = 'signed_out' | 'loading' | 'not_invited' | 'unverified' | 'needs_business' | 'ready' | 'error';

interface AuthContextValue {
  user: AppUser | null;
  loading: boolean;
  configured: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (
    email: string,
    password: string,
    businessName: string,
  ) => Promise<SignUpResult>;
  signOutUser: () => Promise<void>;
  /** Server-side account state (invite, verification, business). */
  accountStatus: AccountStatus;
  accountError: string | null;
  me: MeDto | null;
  business: BusinessDto | null;
  pendingBusinessName: string;
  refreshAccount: () => Promise<unknown>;
  resendVerification: (email?: string) => Promise<void>;
  /** Email a password reset link (it opens the LECOVA web app). */
  sendPasswordReset: (email: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured for this app yet.');
  return supabase;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingBusinessName, setPendingBusinessName] = useState('');
  const queryClient = useQueryClient();
  const meQuery = useQuery({
    queryKey: ['me', user?.uid],
    queryFn: () => api<MeDto>('/me'),
    enabled: Boolean(user),
    retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
  });
  const business = meQuery.data?.businesses[0] ?? null;
  useEffect(() => {
    setApiBusiness(business?.id ?? null);
  }, [business?.id]);
  let accountStatus: AccountStatus = 'signed_out';
  let accountError: string | null = null;
  if (user) {
    if (meQuery.isLoading) accountStatus = 'loading';
    else if (meQuery.error) {
      const e = meQuery.error;
      accountError = e.message;
      accountStatus = e instanceof ApiError && e.code === 'not_invited' ? 'not_invited' : e instanceof ApiError && e.code === 'email_not_verified' ? 'unverified' : 'error';
    } else accountStatus = business ? 'ready' : 'needs_business';
  }

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      // Deferred: Supabase asks that no other auth calls run inside this callback.
      setTimeout(() => {
        const u = session?.user;
        setUser((prev) => {
          if (prev?.uid !== u?.id) resetApiCache();
          return u ? { uid: u.id, email: u.email ?? null, emailVerified: Boolean(u.email_confirmed_at) } : null;
        });
        const pending = (u?.user_metadata as { business_name?: unknown } | undefined)?.business_name;
        if (typeof pending === 'string') setPendingBusinessName((cur) => cur || pending);
        setLoading(false);
      }, 0);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const signIn = async (email: string, password: string) => {
    const { error } = await requireSupabase().auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw error;
  };

  const signUp = async (
    email: string,
    password: string,
    businessName: string,
  ): Promise<SignUpResult> => {
    // The invite list is checked by Supabase before any account is created.
    const { data, error } = await requireSupabase().auth.signUp({
      email: email.trim(),
      password,
      options: { data: { business_name: businessName.trim() } },
    });
    if (error) throw error;
    setPendingBusinessName(businessName.trim());
    return data.session ? 'signed_in' : 'check_email';
  };

  const signOutUser = async () => {
    await supabase?.auth.signOut();
    setApiBusiness(null);
    resetApiCache();
    queryClient.clear();
  };

  const refreshAccount = async () => {
    await supabase?.auth.refreshSession();
    return meQuery.refetch();
  };

  const resendVerification = async (email?: string) => {
    const to = email ?? user?.email;
    if (!supabase || !to) return;
    const { error } = await supabase.auth.resend({ type: 'signup', email: to });
    if (error) throw error;
  };

  const sendPasswordReset = async (email: string) => {
    if (!supabase) return;
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
    if (error) throw error;
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        configured: Boolean(supabase),
        signIn,
        signUp,
        signOutUser,
        accountStatus,
        accountError,
        me: meQuery.data ?? null,
        business,
        pendingBusinessName,
        refreshAccount,
        resendVerification,
        sendPasswordReset,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }
  return context;
}
