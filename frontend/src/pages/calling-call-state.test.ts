import { describe, expect, it } from 'vitest';
import { callableCallingQueue, isAttemptForQueueItem, nextCallingQueueAssignmentId } from './calling-call-state';

const queue = [
  { assignmentId: 'a', campaignCustomerId: 'ca', customer: { id: 'customer-a' } },
  { assignmentId: 'b', campaignCustomerId: 'cb', customer: { id: 'customer-b' } },
  { assignmentId: 'c', campaignCustomerId: 'cc', customer: { id: 'customer-c' } },
];

describe('customer-specific calling state', () => {
  it('keeps starting and active call state scoped to one assignment', () => {
    expect(callableCallingQueue(queue, new Set(['a']), new Set())).toEqual(queue.slice(1));
    expect(callableCallingQueue(queue, new Set(), new Set(['a']))).toEqual(queue.slice(1));
  });

  it('restores active attempts per queue item and does not mark other customers active', () => {
    const rows = [{ ...queue[0], activeAttempt: { id: 'attempt-a' } }, queue[1], queue[2]];
    expect(callableCallingQueue(rows, new Set(), new Set())).toEqual(queue.slice(1));
  });

  it('Next Customer advances among eligible customers without starting a call', () => {
    const eligible = callableCallingQueue(queue, new Set(), new Set(['a']));
    expect(nextCallingQueueAssignmentId(eligible, 'b')).toBe('c');
    expect(nextCallingQueueAssignmentId(eligible, 'c')).toBe('b');
  });

  it('accepts an attempt only when its assignment, campaign customer and customer all match', () => {
    expect(isAttemptForQueueItem({ id: 'attempt-a', assignmentId: 'a', campaignCustomerId: 'ca', customerId: 'customer-a' }, queue[0])).toBe(true);
    expect(isAttemptForQueueItem({ id: 'attempt-a', assignmentId: 'b', campaignCustomerId: 'ca', customerId: 'customer-a' }, queue[0])).toBe(false);
  });
});

