import { describe, expect, it } from 'vitest';
import { campaignAmountChampions, campaignAmountProgress, campaignAmountStatus, campaignDateWindow } from '../utils/campaign-progress';

describe('amount-based campaign progress', () => {
  it('uses the configured amount target and exact remaining amount', () => {
    expect(campaignAmountProgress(66000000, 250000000)).toEqual({
      target: 250000000,
      achieved: 66000000,
      percent: 26.4,
      remaining: 184000000,
    });
  });

  it('keeps amount precision to cents and reports the arithmetic remainder if target is exceeded', () => {
    expect(campaignAmountProgress(150.259, 100)).toEqual({ target: 100, achieved: 150.26, percent: 150.26, remaining: -50.26 });
  });

  it('does not invent an achievement percentage when the amount target is not configured', () => {
    expect(campaignAmountProgress(1250, 0)).toEqual({ target: null, achieved: 1250, percent: null, remaining: null });
    expect(campaignAmountStatus(null).code).toBe('NO_TARGET');
  });

  it('uses the saved campaign date range as inclusive Kolkata calendar dates', () => {
    const range = campaignDateWindow('2026-11-01', '2026-11-30');
    expect(range.startsAt.toISOString()).toBe('2026-10-31T18:30:00.000Z');
    expect(range.endsAt.toISOString()).toBe('2026-11-30T18:30:00.000Z');
  });

  it('selects campaign champions only by positive verified amount and preserves ties', () => {
    expect(campaignAmountChampions([
      { userId: 'a', name: 'Asha', amount: 1000.25 },
      { userId: 'b', name: 'Bharat', amount: 1000.25 },
      { userId: 'c', name: 'Charu', amount: 500 },
      { userId: 'd', name: 'Dev', amount: 0 },
    ])).toEqual([
      { id: 'a', name: 'Asha', amount: 1000.25, contributionPercent: 40 },
      { id: 'b', name: 'Bharat', amount: 1000.25, contributionPercent: 40 },
    ]);
  });
});
