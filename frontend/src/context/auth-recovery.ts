import type { AxiosError, AxiosInstance, InternalAxiosRequestConfig } from 'axios';

type RetriableRequest = InternalAxiosRequestConfig & { authRetry?: boolean };

/** Retry one protected request after refreshing an expired access token. */
export function installAuthRecovery(
  client: AxiosInstance,
  refreshAccessToken: () => Promise<string | null>,
) {
  const interceptorId = client.interceptors.response.use(
    response => response,
    async (error: AxiosError) => {
      const request = error.config as RetriableRequest | undefined;
      const url = request?.url ?? '';
      if (
        error.response?.status !== 401 ||
        !request ||
        request.authRetry ||
        /\/auth\/(?:login|logout|refresh)(?:\?|$)/.test(url)
      ) {
        throw error;
      }

      request.authRetry = true;
      const token = await refreshAccessToken();
      if (!token) throw error;
      request.headers.Authorization = `Bearer ${token}`;
      return client.request(request);
    },
  );

  return () => client.interceptors.response.eject(interceptorId);
}
