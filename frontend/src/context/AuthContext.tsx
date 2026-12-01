import { createContext, useCallback, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import { api } from '../api/client';
import type { CurrentUser } from '../types/auth';
import { createSingleFlight } from './single-flight';
import { installAuthRecovery } from './auth-recovery';
import { getAuthRuntime } from './auth-runtime';
import { canUserCall } from './calling-permissions';
type AuthContextValue = { user: CurrentUser | null; loading: boolean; login: (email: string, password: string) => Promise<void>; logout: () => Promise<void>; can: (permission: string) => boolean };
const AuthContext = createContext<AuthContextValue | undefined>(undefined);
const runtime = getAuthRuntime();
if (runtime.apiClient !== api) {
  // Vite can recreate the Axios instance during HMR. Interceptor IDs belong to
  // one instance, so always install auth handlers on the active client.
  runtime.uninstallResponseInterceptor?.();
  if (runtime.apiClient && runtime.requestInterceptorId !== undefined) {
    runtime.apiClient.interceptors.request.eject(runtime.requestInterceptorId);
  }
  runtime.apiClient = api;
  runtime.refreshSession = createSingleFlight(async () => {
    const response = await api.post('/auth/refresh');
    const session = response.data.data as { accessToken: string; user: CurrentUser };
    runtime.accessToken = session.accessToken;
    return session;
  });
  runtime.requestInterceptorId = api.interceptors.request.use(config => {
    if (runtime.accessToken) config.headers.Authorization = `Bearer ${runtime.accessToken}`;
    return config;
  });
  runtime.uninstallResponseInterceptor = installAuthRecovery(api, async () => {
    try {
      const session = await runtime.refreshSession!();
      window.dispatchEvent(new CustomEvent('kuvik:auth-refreshed', { detail: session.user }));
      return session.accessToken;
    } catch {
      runtime.accessToken = null;
      window.dispatchEvent(new CustomEvent('kuvik:auth-expired'));
      return null;
    }
  });
}
export function AuthProvider({ children }: PropsWithChildren) {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [loading, setLoading] = useState(true);
  const refresh = useCallback(async () => {
    const session = await runtime.refreshSession!();
    runtime.accessToken = session.accessToken;
    setUser(session.user);
  }, []);

  useEffect(() => { void refresh().catch(() => undefined).finally(() => setLoading(false)); }, [refresh]);
  useEffect(() => {
    const onRefreshed = (event: Event) => setUser((event as CustomEvent<CurrentUser>).detail);
    const onExpired = () => setUser(null);
    window.addEventListener('kuvik:auth-refreshed', onRefreshed);
    window.addEventListener('kuvik:auth-expired', onExpired);
    return () => {
      window.removeEventListener('kuvik:auth-refreshed', onRefreshed);
      window.removeEventListener('kuvik:auth-expired', onExpired);
    };
  }, []);

  const login = async (email: string, password: string) => {
    const response = await api.post('/auth/login', { email, password });
    runtime.accessToken = response.data.data.accessToken;
    setUser(response.data.data.user);
  };
  const logout = async () => {
    try { await api.post('/auth/logout'); }
    finally { runtime.accessToken = null; setUser(null); }
  };
  const value = useMemo(() => ({ user, loading, login, logout, can: (permission: string) => {
    return Boolean(user && canUserCall(user.roles, user.permissions, permission));
  } }), [user, loading]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
export const useAuth = () => { const value = useContext(AuthContext); if (!value) throw new Error('useAuth must be used inside AuthProvider'); return value; };
