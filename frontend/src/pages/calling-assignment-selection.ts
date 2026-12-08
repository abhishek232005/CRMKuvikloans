export type CallingAssignmentRow = { campaignCustomerId: string; workflowStatus: string; activeAssignment: unknown | null };

export function selectableCallingCustomerIds(rows: CallingAssignmentRow[]) {
  return rows.filter(row => !row.activeAssignment && row.workflowStatus !== 'COMPLETED').map(row => row.campaignCustomerId);
}

export function areAllCallingCustomersSelected(eligibleIds: string[], selectedIds: string[]) {
  return eligibleIds.length > 0 && eligibleIds.every(id => selectedIds.includes(id));
}

export function updateCallingCustomerSelection(selectedIds: string[], visibleEligibleIds: string[], checked: boolean) {
  const visible = new Set(visibleEligibleIds);
  if (!checked) return selectedIds.filter(id => !visible.has(id));
  return [...new Set([...selectedIds, ...visibleEligibleIds])];
}

export function hasValidReassignmentReason(reason: string) {
  return reason.trim().length >= 2;
}
