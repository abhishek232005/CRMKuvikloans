import { describe, expect, it } from 'vitest';
import { getAuthRuntime } from './auth-runtime';

describe('getAuthRuntime', () => {
  it('returns the same in-memory auth state so hot updates do not drop a signed-in token', () => {
    const first = getAuthRuntime();
    first.accessToken = 'access-token';

    const afterModuleRefresh = getAuthRuntime();
    expect(afterModuleRefresh).toBe(first);
    expect(afterModuleRefresh.accessToken).toBe('access-token');
    afterModuleRefresh.accessToken = null;
  });
});
