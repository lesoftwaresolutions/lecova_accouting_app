import {
  createContext,
  useContext,
  useEffect,
  type ReactNode,
} from 'react';
import { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { BusinessDto, MeDto } from '@workspace/contracts';
import { auth, db, firebaseConfigured } from '@/lib/firebase';
import { ApiError, api, apiMode, resetApiCache, setApiBusiness } from '@/lib/api';
import { supabase, supabaseMode } from '@/lib/supabase';

/** The signed-in person, whichever sign-in service is in use. */
export interface AppUser {
  uid: string;
  email: string | null;
  emailVerified: boolean;
}

/** After sign-up: usable now, or waiting for the person to confirm their email first (Supabase). */
export type SignUpResult = 'signed_in' | 'check_email';

/** Where a signed-in user stands with the shared API (API mode only). */
export type AccountStatus = 'legacy' | 'loading' | 'not_invited' | 'unverified' | 'needs_business' | 'ready' | 'error';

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
  /** API mode: server-side account state (invite, verification, business). */
  accountStatus: AccountStatus;
  accountError: string | null;
  me: MeDto | null;
  business: BusinessDto | null;
  pendingBusinessName: string;
  refreshAccount: () => Promise<unknown>;
  resendVerification: (email?: string) => Promise<void>;
  /** Supabase mode: email a password reset link (it opens the LECOVA web app). */
  sendPasswordReset?: (email: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingBusinessName, setPendingBusinessName] = useState('');
  const queryClient = useQueryClient();
  const meQuery = useQuery({
    queryKey: ['me', user?.uid],
    queryFn: () => api<MeDto>('/me'),
    enabled: apiMode && Boolean(user),
    retry: (count, err) => !(err instanceof ApiError && err.status < 500) && count < 2,
  });
  const business = meQuery.data?.businesses[0] ?? null;
  useEffect(() => {
    setApiBusiness(business?.id ?? null);
  }, [business?.id]);
  let accountStatus: AccountStatus = 'legacy';
  let accountError: string | null = null;
  if (apiMode && user) {
    if (meQuery.isLoading) accountStatus = 'loading';
    else if (meQuery.error) {
      const e = meQuery.error;
      accountError = e.message;
      accountStatus = e instanceof ApiError && e.code === 'not_invited' ? 'not_invited' : e instanceof ApiError && e.code === 'email_not_verified' ? 'unverified' : 'error';
    } else accountStatus = business ? 'ready' : 'needs_business';
  }

  useEffect(() => {
    if (supabaseMode) {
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
    }
    if (!auth || !firebaseConfigured) {
      setLoading(false);
      return;
    }

    return onAuthStateChanged(
      auth,
      (nextUser) => {
        setUser(nextUser ? { uid: nextUser.uid, email: nextUser.email, emailVerified: nextUser.emailVerified } : null);
        setLoading(false);
      },
      () => {
        setUser(null);
        setLoading(false);
      },
    );
  }, []);

  const signIn = async (email: string, password: string) => {
    if (supabaseMode) {
      if (!supabase) throw new Error('Supabase is not configured for this app yet.');
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw error;
      return;
    }
    if (!auth) throw new Error('Firebase is not configured for this app yet.');
    await signInWithEmailAndPassword(auth, email.trim(), password);
  };

  const signUp = async (
    email: string,
    password: string,
    businessName: string,
  ): Promise<SignUpResult> => {
    if (supabaseMode) {
      if (!supabase) throw new Error('Supabase is not configured for this app yet.');
      // The invite list is checked by Supabase before any account is created.
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: { data: { business_name: businessName.trim() } },
      });
      if (error) throw error;
      setPendingBusinessName(businessName.trim());
      return data.session ? 'signed_in' : 'check_email';
    }
    if (!auth || !db) {
      throw new Error('Firebase is not configured for this app yet.');
    }
    if (apiMode) {
      // Shared backend: the API checks the invite list; nothing is stored until it agrees.
      const created = await createUserWithEmailAndPassword(auth, email.trim(), password);
      setPendingBusinessName(businessName.trim());
      await sendEmailVerification(created.user);
      return 'signed_in';
    }
    const credential = await createUserWithEmailAndPassword(
      auth,
      email.trim(),
      password,
    );
    await setDoc(doc(db, 'users', credential.user.uid), {
      email: email.trim(),
      businessName: businessName.trim(),
      createdAt: serverTimestamp(),
    });
    return 'signed_in';
  };

  const signOutUser = async () => {
    if (supabaseMode) {
      await supabase?.auth.signOut();
    } else {
      if (!auth) throw new Error('Firebase is not configured for this app yet.');
      await signOut(auth);
    }
    setApiBusiness(null);
    resetApiCache();
    queryClient.clear();
  };

  const refreshAccount = async () => {
    if (supabaseMode) {
      await supabase?.auth.refreshSession();
    } else if (auth?.currentUser) {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
    }
    return meQuery.refetch();
  };

  const resendVerification = async (email?: string) => {
    if (supabaseMode) {
      const to = email ?? user?.email;
      if (!supabase || !to) return;
      const { error } = await supabase.auth.resend({ type: 'signup', email: to });
      if (error) throw error;
      return;
    }
    if (auth?.currentUser) await sendEmailVerification(auth.currentUser);
  };

  const sendPasswordReset = supabaseMode
    ? async (email: string) => {
        if (!supabase) return;
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim());
        if (error) throw error;
      }
    : undefined;

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        configured: supabaseMode ? Boolean(supabase) : firebaseConfigured,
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
