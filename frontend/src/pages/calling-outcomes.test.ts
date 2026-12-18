import { describe, expect, it } from 'vitest';
import { callingOutcomeLabel, callingOutcomeOptions } from './calling-outcomes';

describe('calling outcome options', () => {
  it('keeps existing options and exposes the new outcomes with display labels', () => {
    expect(callingOutcomeOptions).toContainEqual({ value: 'NOT_ATTENDED_CALL', label: 'Not attended call' });
    expect(callingOutcomeOptions).toContainEqual({ value: 'PHONE_SWITCHED_OFF', label: 'Phone switched off' });
    expect(callingOutcomeOptions).toContainEqual({ value: 'INTERESTED', label: 'Interested' });
    expect(callingOutcomeLabel('PHONE_SWITCHED_OFF')).toBe('Phone switched off');
    expect(callingOutcomeLabel('NOT_ATTENDED_CALL')).toBe('Not attended call');
  });
});
