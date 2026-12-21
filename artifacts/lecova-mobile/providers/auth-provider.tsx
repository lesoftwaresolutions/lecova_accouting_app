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
  type User,
} from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { BusinessDto, MeDto } from '@workspace/contracts';
import { auth, db, firebaseConfigured } from '@/lib/firebase';
import { ApiError, api, apiMode, setApiBusiness } from '@/lib/api';

/** Where a signed-in user stands with the shared API (API mode only). */
export type AccountStatus = 'legacy' | 'loading' | 'not_invited' | 'unverified' | 'needs_business' | 'ready' | 'error';

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  configured: boolean;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (
    email: string,
    password: string,
    businessName: string,
  ) => Promise<void>;
  signOutUser: () => Promise<void>;
  /** API mode: server-side account state (invite, verification, business). */
  accountStatus: AccountStatus;
  accountError: string | null;
  me: MeDto | null;
  business: BusinessDto | null;
  pendingBusinessName: string;
  refreshAccount: () => Promise<unknown>;
  resendVerification: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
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
    if (!auth || !firebaseConfigured) {
      setLoading(false);
      return;
    }

    return onAuthStateChanged(
      auth,
      (nextUser) => {
        setUser(nextUser);
        setLoading(false);
      },
      () => {
        setUser(null);
        setLoading(false);
      },
    );
  }, []);

  const signIn = async (email: string, password: string) => {
    if (!auth) throw new Error('Firebase is not configured for this app yet.');
    await signInWithEmailAndPassword(auth, email.trim(), password);
  };

  const signUp = async (
    email: string,
    password: string,
    businessName: string,
  ) => {
    if (!auth || !db) {
      throw new Error('Firebase is not configured for this app yet.');
    }
    if (apiMode) {
      // Shared backend: the API checks the invite list; nothing is stored until it agrees.
      const created = await createUserWithEmailAndPassword(auth, email.trim(), password);
      setPendingBusinessName(businessName.trim());
      await sendEmailVerification(created.user);
      return;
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
  };

  const signOutUser = async () => {
    if (!auth) throw new Error('Firebase is not configured for this app yet.');
    await signOut(auth);
    setApiBusiness(null);
    queryClient.clear();
  };

  const refreshAccount = async () => {
    if (auth?.currentUser) {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
    }
    return meQuery.refetch();
  };

  const resendVerification = async () => {
    if (auth?.currentUser) await sendEmailVerification(auth.currentUser);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        configured: firebaseConfigured,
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
