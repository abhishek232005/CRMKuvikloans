import { describe, expect, it, vi } from 'vitest';
import { createSingleFlight } from './single-flight';

describe('createSingleFlight', () => {
  it('shares concurrent refresh requests and allows a later refresh', async () => {
    let resolveRefresh!: (value: string) => void;
    const operation = vi.fn(() => new Promise<string>(resolve => { resolveRefresh = resolve; }));
    const refresh = createSingleFlight(operation);

    const first = refresh();
    const second = refresh();
    expect(second).toBe(first);
    expect(operation).toHaveBeenCalledTimes(1);

    resolveRefresh('session');
    await expect(first).resolves.toBe('session');
    const later = refresh();
    expect(operation).toHaveBeenCalledTimes(2);
    resolveRefresh('next-session');
    await expect(later).resolves.toBe('next-session');
  });
});
