/** Per-transaction assignment chunk. The overall selection is intentionally uncapped. */
export const CALLING_ASSIGNMENT_CHUNK_SIZE = 250;

export type CallingRangedRow = {
  campaignCustomerId: string;
  workflowStatus: string;
  activeAssignment: unknown | null;
  customer?: { fullName?: string };
};

export type CallingRowRangeSelection = {
  ok: boolean;
  selectedIds: string[];
  error?: string;
};

export function selectCallingRowsByRange(
  input: string,
  rows: CallingRangedRow[],
  currentlySelectedIds: string[],
): CallingRowRangeSelection {
  const source = input.trim();
  if (!source) return { ok: false, selectedIds: currentlySelectedIds, error: 'Enter one or more row numbers or ranges.' };

  const ranges: Array<{ start: number; end: number }> = [];
  for (const part of source.split(',')) {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!match) return { ok: false, selectedIds: currentlySelectedIds, error: `Invalid row range “${part.trim()}”. Use values such as 5, 1-50, or 1-50, 60-80.` };
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) {
      return { ok: false, selectedIds: currentlySelectedIds, error: `Invalid row range “${part.trim()}”. Row numbers must be positive and ranges must ascend.` };
    }
    if (end > rows.length) return { ok: false, selectedIds: currentlySelectedIds, error: `Row ${end} is outside the current filtered list, which has ${rows.length} rows.` };
    ranges.push({ start, end });
  }

  const orderedRanges = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let index = 1; index < orderedRanges.length; index++) {
    const previous = orderedRanges[index - 1];
    const current = orderedRanges[index];
    if (current.start <= previous.end) return { ok: false, selectedIds: currentlySelectedIds, error: `Duplicate row selection: row ${current.start} is included more than once.` };
  }

  const requested: number[] = [];
  for (const { start, end } of ranges) for (let rowNumber = start; rowNumber <= end; rowNumber++) requested.push(rowNumber);

  const selectedIdSet = new Set(currentlySelectedIds);
  const alreadySelected = requested.filter(rowNumber => selectedIdSet.has(rows[rowNumber - 1].campaignCustomerId));
  if (alreadySelected.length) return { ok: false, selectedIds: currentlySelectedIds, error: `Rows already selected: ${alreadySelected.join(', ')}. Clear the current selection or choose different rows.` };

  const ineligible = requested.filter(rowNumber => {
    const row = rows[rowNumber - 1];
    return Boolean(row.activeAssignment) || row.workflowStatus === 'COMPLETED';
  });
  if (ineligible.length) {
    const details = ineligible.map(rowNumber => {
      const row = rows[rowNumber - 1];
      const name = row.customer?.fullName ? ` (${row.customer.fullName})` : '';
      return `${rowNumber}${name}`;
    });
    return { ok: false, selectedIds: currentlySelectedIds, error: `Rows are already assigned or completed and were not selected: ${details.join(', ')}.` };
  }

  return { ok: true, selectedIds: [...currentlySelectedIds, ...requested.map(rowNumber => rows[rowNumber - 1].campaignCustomerId)] };
}
