const KOLKATA_OFFSET_MS = 330 * 60 * 1000;

/** Monday 00:00 through the following Monday 00:00 in Asia/Kolkata. */
export function kolkataWeekRange(now = new Date()) {
  const local = new Date(now.getTime() + KOLKATA_OFFSET_MS);
  const weekday = (local.getUTCDay() + 6) % 7;
  const startsAt = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - weekday) - KOLKATA_OFFSET_MS);
  const localMonday = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() - weekday));
  return { startsAt, endsAt: new Date(startsAt.getTime() + 7 * 86_400_000), weekStart: localMonday.toISOString().slice(0, 10) };
}

export function performanceStatus(percent: number | null) {
  if (percent === null) return { code: 'NO_TARGET', label: 'Target not configured', emoji: 'ℹ️', suggestion: 'Ask your manager to set a target for this period.' };
  if (percent >= 100) return { code: 'EXCELLENT', label: 'Excellent', emoji: '🔥', suggestion: 'Outstanding work—maintain quality follow-ups and help the team grow.' };
  if (percent >= 80) return { code: 'GOOD_PROGRESS', label: 'Good Progress', emoji: '👏', suggestion: 'You are close to target. Keep a consistent follow-up rhythm.' };
  if (percent >= 50) return { code: 'NEEDS_IMPROVEMENT', label: 'Needs Improvement', emoji: '⚡', suggestion: 'Focus on consistent follow-ups and new lead generation this week.' };
  return { code: 'CRITICAL_ATTENTION', label: 'Critical Attention', emoji: '🚨', suggestion: 'Prioritise new qualified leads and daily follow-ups; your manager can help remove blockers.' };
}

export type WeeklyCreator = { userId: string; name: string; leads: number };
export type RankedWeeklyCreator = WeeklyCreator & { rank: number };

/**
 * Competition ranking for creator-attributed weekly lead counts. Zero-count
 * rows are deliberately excluded: they have not generated a lead this week.
 * The public board includes rank positions 1–3 and every employee tied at 3.
 */
export function rankWeeklyCreators(rows: WeeklyCreator[]): RankedWeeklyCreator[] {
  const ordered = rows.filter(row => row.leads > 0).sort((left, right) => right.leads - left.leads || left.name.localeCompare(right.name));
  let priorLeads: number | undefined;
  let rank = 0;
  return ordered.map((row, index) => {
    if (row.leads !== priorLeads) rank = index + 1;
    priorLeads = row.leads;
    return { ...row, rank };
  });
}

export function weeklyPodium(rows: WeeklyCreator[]) {
  return rankWeeklyCreators(rows).filter(row => row.rank <= 3);
}

export function targetProgress(achieved: number, target?: number) {
  if (target === undefined || target <= 0) return { target: null, achieved, percent: null, remaining: null };
  return { target, achieved, percent: Math.round((achieved / target) * 100), remaining: Math.max(0, target - achieved) };
}
