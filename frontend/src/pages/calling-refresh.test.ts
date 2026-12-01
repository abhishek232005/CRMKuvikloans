import { describe, expect, it, vi } from 'vitest';
import { refreshCallingViews } from './calling-refresh';

describe('calling outcome refresh permissions', () => {
  it('does not request the manager report for an employee after saving an outcome', async () => {
    const refetchers = { queue: vi.fn().mockResolvedValue(undefined), callbacks: vi.fn().mockResolvedValue(undefined), report: vi.fn().mockRejectedValue(new Error('403')) };
    await expect(refreshCallingViews(refetchers, false)).resolves.toBe(false);
    expect(refetchers.queue).toHaveBeenCalledOnce();
    expect(refetchers.callbacks).toHaveBeenCalledOnce();
    expect(refetchers.report).not.toHaveBeenCalled();
  });

  it('refreshes the report for an authorized manager and reports refresh errors separately', async () => {
    const refetchers = { queue: vi.fn().mockResolvedValue(undefined), callbacks: vi.fn().mockResolvedValue(undefined), report: vi.fn().mockRejectedValue(new Error('network')) };
    await expect(refreshCallingViews(refetchers, true)).resolves.toBe(true);
    expect(refetchers.report).toHaveBeenCalledOnce();
  });
});
