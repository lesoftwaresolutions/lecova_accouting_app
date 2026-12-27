import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { BusinessDto, MeDto } from '@workspace/contracts';
import { ApiError, api, currentBusinessId, resetApiCache, setBusinessId } from './api';
import { authBackend, type AuthUser } from './auth-backends';

export type AuthStatus = 'starting' | 'signed_out' | 'not_invited' | 'unverified' | 'needs_business' | 'ready' | 'error' | 'unconfigured' | 'recovery';

interface AuthState {
  status: AuthStatus;
  user: AuthUser | null;
  me: MeDto | null;
  business: BusinessDto | null;
  error: string | null;
  isAdmin: boolean;
  signOut: () => Promise<void>;
  selectBusiness: (id: string) => void;
  refresh: () => Promise<unknown>;
  /** The person followed a password reset link and has now chosen a new password. */
  finishRecovery: () => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [ready, setReady] = useState(!authBackend.configured);
  const [recovery, setRecovery] = useState(false);
  const [selected, setSelected] = useState<string | null>(currentBusinessId());

  useEffect(() => {
    if (!authBackend.configured) return;
    return authBackend.onChange((u, event) => {
      setUser((prev) => {
        if (prev?.id !== u?.id) {
          resetApiCache();
          queryClient.removeQueries({ queryKey: ['me'] });
        }
        return u;
      });
      if (event === 'password_recovery') setRecovery(true);
      setReady(true);
    });
  }, [queryClient]);

  const signedIn = Boolean(user);
  const me = useQuery({
    queryKey: ['me', user?.id],
    queryFn: () => api<MeDto>('/me'),
    enabled: ready && signedIn && !recovery,
    retry: (count, err) => !(err instanceof ApiError && [401, 403].includes(err.status)) && count < 2,
  });

  const businesses = me.data?.businesses ?? [];
  const business = businesses.find((b) => b.id === selected) ?? businesses[0] ?? null;
  useEffect(() => {
    if (business && business.id !== currentBusinessId()) setBusinessId(business.id);
  }, [business]);

  let status: AuthStatus;
  let error: string | null = null;
  if (!authBackend.configured) status = 'unconfigured';
  else if (!ready) status = 'starting';
  else if (recovery && user) status = 'recovery';
  else if (!signedIn) status = 'signed_out';
  else if (me.isLoading) status = 'starting';
  else if (me.error) {
    const e = me.error;
    if (e instanceof ApiError && e.code === 'not_invited') status = 'not_invited';
    else if (e instanceof ApiError && e.code === 'email_not_verified') status = 'unverified';
    else if (e instanceof ApiError && e.status === 401) status = 'signed_out';
    else status = 'error';
    error = e.message;
  } else if (!business) status = 'needs_business';
  else status = 'ready';

  const signOut = useCallback(async () => {
    await authBackend.signOut();
    setRecovery(false);
    setBusinessId(null);
    setSelected(null);
    resetApiCache();
    queryClient.clear();
  }, [queryClient]);

  const value = useMemo<AuthState>(
    () => ({
      status,
      user,
      me: me.data ?? null,
      business,
      error,
      isAdmin: Boolean(me.data?.isAdmin),
      signOut,
      selectBusiness: (id) => {
        setBusinessId(id);
        setSelected(id);
        queryClient.invalidateQueries();
      },
      refresh: () => me.refetch(),
      finishRecovery: () => setRecovery(false),
    }),
    [status, user, me, business, error, signOut, queryClient],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}

/** Current business; only call inside the signed-in app. */
export function useBusiness(): BusinessDto {
  const { business } = useAuth();
  if (!business) throw new Error('No business selected');
  return business;
}

export const canWrite = (b: BusinessDto | null) => b?.role === 'owner' || b?.role === 'editor';
