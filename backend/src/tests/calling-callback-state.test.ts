import { describe, expect, it } from 'vitest';
import { classifyCallingCallback } from '../services/calling-callback-state';

describe('Calling callback status', () => {
  const now = new Date('2026-12-01T12:00:00.000Z');

  it('classifies scheduled callbacks as upcoming or overdue', () => {
    expect(classifyCallingCallback('2026-12-01T13:00:00.000Z', null, now)).toBe('upcoming');
    expect(classifyCallingCallback('2026-12-01T11:00:00.000Z', null, now)).toBe('overdue');
  });

  it('marks a callback completed only after its follow-up outcome is saved', () => {
    expect(classifyCallingCallback('2026-12-01T11:00:00.000Z', '2026-12-01T11:10:00.000Z', now)).toBe('completed');
  });
});
