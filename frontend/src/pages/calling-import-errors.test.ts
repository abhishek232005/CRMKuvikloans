import { describe, expect, it } from 'vitest';
import { callingImportFailureMessage } from './calling-import-errors';

describe('Calling import request errors', () => {
  it('preserves the backend validation message', () => {
    expect(callingImportFailureMessage({ response: { status: 400, data: { message: 'Import exceeds 20,000 data rows' } } }, 'upload'))
      .toBe('Import exceeds 20,000 data rows');
  });

  it('explains that a batch may already be staged when preview cannot reach the API', () => {
    expect(callingImportFailureMessage({ message: 'Network Error' }, 'validation preview'))
      .toContain('upload may already be staged');
  });

  it('reports server status and directs the user to backend logs', () => {
    expect(callingImportFailureMessage({ response: { status: 500, data: { message: 'An unexpected error occurred' } } }, 'commit'))
      .toContain('HTTP 500');
  });

  it('does not hide an upload safety rejection behind a generic message', () => {
    expect(callingImportFailureMessage({ response: { status: 413, data: { message: 'The request could not be completed.' } } }, 'upload'))
      .toContain('20,000 data rows');
  });
});
