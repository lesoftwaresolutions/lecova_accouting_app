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
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, firebaseConfigured } from '@/lib/firebase';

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
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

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
