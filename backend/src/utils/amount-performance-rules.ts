const KOLKATA_OFFSET_MS = 330 * 60 * 1000;

export function amountPeriod(month?: string) {
  const local = new Date(Date.now() + KOLKATA_OFFSET_MS);
  const selected = month && /^\d{4}-\d{2}$/.test(month) ? month : local.toISOString().slice(0, 7);
  const [year, monthNumber] = selected.split('-').map(Number);
  const start = (y: number, m: number) => new Date(Date.UTC(y, m, 1) - KOLKATA_OFFSET_MS);
  const startsAt = start(year, monthNumber - 1);
  return { month: selected, startsAt, endsAt: start(year, monthNumber), previousStartsAt: start(year, monthNumber - 2), previousEndsAt: startsAt };
}

export function amountAchievement(achieved: number, target: number | null) {
  if (!target || target <= 0) return { target: null, percent: null, remaining: null };
  return { target, percent: Math.round(achieved / target * 10000) / 100, remaining: Math.round(Math.max(0, target - achieved) * 100) / 100 };
}
