import { describe, expect, it } from 'vitest';
import { amountAchievement, amountPeriod } from '../utils/amount-performance-rules';

describe('amount performance rules', () => {
  it('uses Asia/Kolkata calendar-month boundaries', () => {
    const period = amountPeriod('2026-11');
    expect(period.startsAt.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(period.endsAt.toISOString()).toBe('2026-11-30T18:30:00.000Z');
  });
  it('keeps overachievement uncapped and remaining non-negative', () => {
    expect(amountAchievement(900000, 400000)).toEqual({ target: 400000, percent: 225, remaining: 0 });
  });
  it('reports no achievement rate until an amount target exists', () => {
    expect(amountAchievement(750000, null)).toEqual({ target: null, percent: null, remaining: null });
  });
});
