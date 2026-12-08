import { describe, expect, it } from 'vitest';
import { isCallingSourceMappedElsewhere, sanitizeCallingImportMapping, suggestCallingImportMapping, updateCallingImportMapping } from './calling-import-mapping';

describe('Calling import column suggestions', () => {
  it.each([
    [['Customer Name', 'Mobile Number'], { fullName: 'Customer Name', mobile: 'Mobile Number' }],
    [['CUSTOMER_FULL_NAME', 'Phone No.'], { fullName: 'CUSTOMER_FULL_NAME', mobile: 'Phone No.' }],
    [['Applicant Name', 'Contact Number', 'Monthly Salary'], { fullName: 'Applicant Name', mobile: 'Contact Number', monthlyIncome: 'Monthly Salary' }],
    [['Borrower Name', 'Primary Mobile Number', 'Loan Product'], { fullName: 'Borrower Name', mobile: 'Primary Mobile Number', loanType: 'Loan Product' }],
    [[' Name ', 'MOBILE-NO', 'E-mail Address'], { fullName: ' Name ', mobile: 'MOBILE-NO', email: 'E-mail Address' }],
  ])('maps common header variation %j', (headers, expected) => {
    expect(suggestCallingImportMapping(headers)).toEqual(expected);
  });

  it('does not guess when required fields are absent', () => {
    expect(suggestCallingImportMapping(['Region', 'Product'])).toEqual({ loanType: 'Product' });
  });

  it('omits empty optional fields and keeps one mapping for duplicate source headers', () => {
    expect(sanitizeCallingImportMapping({ fullName: 'Name', mobile: 'Mobile', alternateMobile: ' Mobile ', state: '', employmentType: '   ' }))
      .toEqual({ fullName: 'Name', mobile: 'Mobile' });
  });

  it('blocks mapping one source column to multiple fields and allows clearing a field', () => {
    const mapping = { fullName: 'Name', mobile: 'Mobile' };
    expect(isCallingSourceMappedElsewhere('alternateMobile', 'Mobile Number', { ...mapping, mobile: 'Mobile Number' })).toBe(true);
    expect(updateCallingImportMapping(mapping, 'alternateMobile', 'Mobile')).toEqual(mapping);
    expect(updateCallingImportMapping(mapping, 'alternateMobile', '')).toEqual(mapping);
    expect(updateCallingImportMapping({ ...mapping, alternateMobile: 'Secondary Phone' }, 'alternateMobile', '')).toEqual(mapping);
  });
});
