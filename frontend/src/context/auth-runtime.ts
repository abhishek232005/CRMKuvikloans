export type AuthSession = { accessToken: string; user: import('../types/auth').CurrentUser };
export type AuthRuntime = {
  accessToken: string | null;
  refreshSession?: () => Promise<AuthSession>;
  requestInterceptorId?: number;
  apiClient?: import('axios').AxiosInstance;
  uninstallResponseInterceptor?: () => void;
};

/** Keep auth state alive across Vite hot updates while keeping tokens out of persistent storage. */
export function getAuthRuntime(): AuthRuntime {
  const host = globalThis as typeof globalThis & { __kuvikCrmAuthRuntime?: AuthRuntime };
  host.__kuvikCrmAuthRuntime ??= { accessToken: null };
  return host.__kuvikCrmAuthRuntime;
}
