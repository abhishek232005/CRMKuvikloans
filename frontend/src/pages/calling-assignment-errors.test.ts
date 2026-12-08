import { describe, expect, it } from 'vitest';
import { callingAssignmentFailureMessage } from './calling-assignment-errors';

describe('Calling assignment failure messages', () => {
  it('shows the backend validation detail', () => {
    expect(callingAssignmentFailureMessage({ response: { status: 409, data: { message: 'One or more campaign customers are already actively assigned; use reassignment' } } }))
      .toContain('already actively assigned');
  });

  it('replaces generic server text with the response status', () => {
    expect(callingAssignmentFailureMessage({ response: { status: 500, data: { message: 'An unexpected error occurred' } } }))
      .toContain('HTTP 500');
  });

  it('distinguishes timeouts and requests without an API response', () => {
    expect(callingAssignmentFailureMessage({ code: 'ETIMEDOUT' })).toContain('timed out');
    expect(callingAssignmentFailureMessage({ message: 'Network Error' })).toContain('did not return a response');
  });
});
