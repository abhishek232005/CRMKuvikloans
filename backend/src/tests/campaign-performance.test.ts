import { describe, expect, it } from 'vitest';
import { kolkataWeekRange, performanceStatus, rankWeeklyCreators, targetProgress, weeklyPodium } from '../utils/performance-rules';

describe('campaign performance rules', () => {
  it('uses Monday to Sunday for a Kolkata weekly period', () => {
    const range = kolkataWeekRange(new Date('2026-11-18T08:00:00.000Z'));
    expect(range.weekStart).toBe('2026-11-16');
    expect(range.startsAt.toISOString()).toBe('2026-11-15T18:30:00.000Z');
    expect(range.endsAt.toISOString()).toBe('2026-11-22T18:30:00.000Z');
  });

  it.each([[100, 'EXCELLENT'], [80, 'GOOD_PROGRESS'], [50, 'NEEDS_IMPROVEMENT'], [49, 'CRITICAL_ATTENTION']] as const)(
    'assigns the agreed performance status at %i%%', (percent, code) => expect(performanceStatus(percent).code).toBe(code),
  );

  it('does not label an employee as failed when a target is missing', () => {
    expect(performanceStatus(null)).toMatchObject({ code: 'NO_TARGET', label: 'Target not configured' });
  });

  it('uses competition ranks for tied lead counts', () => {
    const ranked = rankWeeklyCreators([
      { userId: 'a', name: 'Asha', leads: 9 }, { userId: 'b', name: 'Bharat', leads: 7 },
      { userId: 'c', name: 'Charu', leads: 7 }, { userId: 'd', name: 'Dev', leads: 5 },
    ]);
    expect(ranked.map(row => [row.userId, row.rank])).toEqual([['a', 1], ['b', 2], ['c', 2], ['d', 4]]);
  });

  it('includes every employee tied at third rank and excludes zero leads', () => {
    const podium = weeklyPodium([
      { userId: 'a', name: 'Asha', leads: 10 }, { userId: 'b', name: 'Bharat', leads: 8 },
      { userId: 'c', name: 'Charu', leads: 6 }, { userId: 'd', name: 'Dev', leads: 6 }, { userId: 'z', name: 'Zero', leads: 0 },
    ]);
    expect(podium.map(row => [row.userId, row.rank])).toEqual([['a', 1], ['b', 2], ['c', 3], ['d', 3]]);
  });

  it('keeps all eligible employees when fewer than three participate', () => {
    expect(weeklyPodium([{ userId: 'a', name: 'Asha', leads: 4 }, { userId: 'b', name: 'Bharat', leads: 2 }]).map(row => row.rank)).toEqual([1, 2]);
  });

  it('reports over-target achievement without negative remaining leads', () => {
    expect(targetProgress(9, 4)).toEqual({ target: 4, achieved: 9, percent: 225, remaining: 0 });
  });
});
