export type CampaignAmountProgress = {
  target: number | null;
  achieved: number;
  percent: number | null;
  remaining: number | null;
};

/** Campaign date fields are MySQL DATE values; interpret both as Kolkata dates. */
export function campaignDateWindow(startsOn: string, endsOn: string) {
  const startsAt = new Date(`${startsOn}T00:00:00+05:30`);
  const endMidnight = new Date(`${endsOn}T00:00:00+05:30`);
  return { startsAt, endsAt: new Date(endMidnight.getTime() + 86_400_000) };
}

function cents(value: number) {
  return Math.round((value + Number.EPSILON) * 100);
}

/** Calculate campaign performance exclusively from rupee amounts. */
export function campaignAmountProgress(achievedAmount: number, targetAmount: number) {
  const achievedCents = cents(achievedAmount);
  const targetCents = cents(targetAmount);
  const achieved = achievedCents / 100;
  if (targetCents <= 0) return { target: null, achieved, percent: null, remaining: null } satisfies CampaignAmountProgress;
  return {
    target: targetCents / 100,
    achieved,
    percent: Math.round((achievedCents / targetCents) * 10_000) / 100,
    remaining: (targetCents - achievedCents) / 100,
  } satisfies CampaignAmountProgress;
}

export function campaignAmountStatus(percent: number | null) {
  if (percent === null) return { code: 'NO_TARGET', label: 'Target not configured', emoji: 'ℹ️', suggestion: 'Ask an administrator to set the campaign amount target.' };
  if (percent >= 100) return { code: 'TARGET_ACHIEVED', label: 'Target achieved', emoji: '🎉', suggestion: 'The campaign amount target has been achieved.' };
  if (percent >= 80) return { code: 'GOOD_PROGRESS', label: 'Good progress', emoji: '👏', suggestion: 'The campaign is close to its disbursement amount target.' };
  if (percent >= 50) return { code: 'IN_PROGRESS', label: 'In progress', emoji: '⚡', suggestion: 'Continue verified loan processing and disbursements in this campaign.' };
  return { code: 'EARLY_PROGRESS', label: 'Early progress', emoji: 'ℹ️', suggestion: 'Verified fully disbursed loan amounts count toward this campaign.' };
}

export type CampaignAmountRow = { userId: string; name: string; amount: number };

/** Return all employees tied for the highest verified campaign disbursement. */
export function campaignAmountChampions(rows: CampaignAmountRow[]) {
  const eligible = rows.filter(row => row.amount > 0).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));
  if (!eligible.length) return [];
  const highestCents = cents(eligible[0].amount);
  const totalCents = eligible.reduce((sum, row) => sum + cents(row.amount), 0);
  return eligible.filter(row => cents(row.amount) === highestCents).map(row => ({
    id: row.userId,
    name: row.name,
    amount: cents(row.amount) / 100,
    contributionPercent: totalCents ? Math.round((cents(row.amount) / totalCents) * 10_000) / 100 : 0,
  }));
}
