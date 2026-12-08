export type CallingQueueCallItem = {
  assignmentId: string;
  activeAttempt?: { id: string } | null;
};

export function callableCallingQueue<T extends CallingQueueCallItem>(
  items: T[],
  startingAssignmentIds: ReadonlySet<string>,
  activeAssignmentIds: ReadonlySet<string>,
) {
  return items.filter(item => !startingAssignmentIds.has(item.assignmentId)
    && !activeAssignmentIds.has(item.assignmentId)
    && !item.activeAttempt);
}

export function nextCallingQueueAssignmentId<T extends CallingQueueQueueItem>(items: T[], currentAssignmentId: string) {
  if (!items.length) return '';
  const currentIndex = items.findIndex(item => item.assignmentId === currentAssignmentId);
  return items[(currentIndex + 1 + items.length) % items.length].assignmentId;
}

type CallingQueueQueueItem = { assignmentId: string };

export function isAttemptForQueueItem(
  attempt: { id: string; assignmentId?: string; campaignCustomerId?: string; customerId?: string },
  item: { assignmentId: string; campaignCustomerId: string; customer: { id: string } },
) {
  return attempt.assignmentId === item.assignmentId
    && attempt.campaignCustomerId === item.campaignCustomerId
    && attempt.customerId === item.customer.id;
}

