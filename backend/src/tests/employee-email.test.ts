import { describe, expect, it } from 'vitest';
import { employeeLoginEmailCandidates, legacyEmployeeEmail } from '../services/employee-email';

describe('employee login email compatibility', () => {
  it('accepts the previous Fardeen seed address and resolves the canonical account', () => {
    expect(employeeLoginEmailCandidates('fardeen@gamil.com')).toEqual([
      'fardeen@gamil.com',
      'fardeen@kuvikloans.com',
    ]);
  });

  it('normalizes whitespace and casing without changing password text', () => {
    expect(employeeLoginEmailCandidates('  Fardeen@Gamil.com  ')).toEqual([
      'fardeen@gamil.com',
      'fardeen@kuvikloans.com',
    ]);
  });

  it('looks up old employee records during seeding to avoid duplicate accounts', () => {
    expect(legacyEmployeeEmail('fardeen@kuvikloans.com')).toBe('fardeen@gamil.com');
  });
});
