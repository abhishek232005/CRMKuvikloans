import axios, { AxiosError, type AxiosAdapter } from 'axios';
import { describe, expect, it, vi } from 'vitest';
import { installAuthRecovery } from './auth-recovery';

describe('installAuthRecovery', () => {
  it('refreshes once and retries a protected request with the new token', async () => {
    const client = axios.create();
    const adapter = vi.fn<AxiosAdapter>(config => {
      if (config.headers.Authorization === 'Bearer fresh-token') {
        return Promise.resolve({ data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config });
      }
      return Promise.reject(new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, undefined, {
        data: { message: 'Authentication required' }, status: 401, statusText: 'Unauthorized', headers: {}, config,
      }));
    });
    client.defaults.adapter = adapter;
    const refresh = vi.fn(async () => 'fresh-token');
    const uninstall = installAuthRecovery(client, refresh);

    await expect(client.get('/customers')).resolves.toMatchObject({ data: { ok: true } });
    expect(adapter).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledTimes(1);
    uninstall();
  });

  it('does not recursively refresh auth endpoints', async () => {
    const client = axios.create();
    const adapter = vi.fn<AxiosAdapter>(config => Promise.reject(new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', config, undefined, {
      data: { message: 'Authentication required' }, status: 401, statusText: 'Unauthorized', headers: {}, config,
    })));
    client.defaults.adapter = adapter;
    const refresh = vi.fn(async () => 'fresh-token');
    const uninstall = installAuthRecovery(client, refresh);

    await expect(client.post('/auth/refresh')).rejects.toMatchObject({ response: { status: 401 } });
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    uninstall();
  });
});
