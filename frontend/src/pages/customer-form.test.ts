import { describe, expect, it } from 'vitest';
import { customerFormValues, customerPayload, employmentTypes, validateCustomerForm } from './customer-form';

describe('Customer intake form', () => {
  it('uses only the approved employment types', () => {
    expect(employmentTypes).toEqual(['Salary', 'Professional', 'Self Employed']);
  });

  it('requires the lead intake fields on create', () => {
    const errors = validateCustomerForm(customerFormValues(), false);
    expect(errors).toMatchObject({ fullName: expect.any(String), mobile: expect.any(String), employmentType: expect.any(String), requestedLoanAmount: expect.any(String), preferredProductId: expect.any(String), sourceId: expect.any(String), campaignId: expect.any(String) });
  });

  it('builds a salary payload without removed fields', () => {
    const values = customerFormValues({ fullName: 'Customer QA', mobile: '9876543210', employmentType: 'Salary', organizationName: 'Kuvik', monthlyIncome: 50000, existingEmi: 12000, workLocation: 'Pune', requestedLoanAmount: 200000, preferredProductId: '11111111-1111-4111-8111-111111111111', sourceId: '22222222-2222-4222-8222-222222222222', campaignId: '33333333-3333-4333-8333-333333333333' });
    const payload = customerPayload(values, false);
    expect(payload).toMatchObject({ employmentType: 'Salary', organizationName: 'Kuvik', monthlyIncome: 50000, existingEmi: 12000, documentPending: true });
    expect(payload).not.toHaveProperty('alternateMobile');
    expect(payload).not.toHaveProperty('annualIncome');
    expect(payload).not.toHaveProperty('occupation');
  });

  it('maps professional-only financial fields and preserves document-pending state', () => {
    const values = customerFormValues({ employmentType: 'Professional', professionalType: 'CA', registrationNumber: 'CA-12345', businessAddress: 'Office address', businessVintageMonths: 36, netReceipt: 125000, existingEmi: 25000, lifecycleStatus: 'REJECTED', documentPending: false });
    const payload = customerPayload(values, true);
    expect(payload).toMatchObject({ professionalType: 'CA', registrationNumber: 'CA-12345', businessAddress: 'Office address', businessVintageMonths: 36, netReceipt: 125000, existingEmi: 25000, documentPending: false });
    expect(payload).not.toHaveProperty('caBank');
    expect(payload).not.toHaveProperty('organizationName');
    expect(payload).not.toHaveProperty('lifecycleStatus');
  });

  it('sends separate GST and MSME values for Self Employed and excludes removed fields', () => {
    const values = customerFormValues({ employmentType: 'Self Employed', professionalType: 'Doctor', registrationNumber: 'MED-12', organizationName: 'Business', gstDetails: 'GSTIN-123', msmeDetails: 'UDYAM-456' });
    const payload = customerPayload(values, true);
    expect(payload).toHaveProperty('organizationName', 'Business');
    expect(payload).toHaveProperty('gstDetails', 'GSTIN-123');
    expect(payload).toHaveProperty('msmeDetails', 'UDYAM-456');
    expect(payload).not.toHaveProperty('netReceipt');
    expect(payload).not.toHaveProperty('businessVintageMonths');
    expect(payload).not.toHaveProperty('existingEmi');
    expect(payload).not.toHaveProperty('professionalType');
    expect(payload).not.toHaveProperty('registrationNumber');
  });

  it('requires a CA or Doctor selection for professionals', () => {
    expect(validateCustomerForm(customerFormValues({ employmentType: 'Professional' }), false)).toHaveProperty('professionalType');
  });

  it('rejects a negative existing EMI', () => {
    expect(validateCustomerForm(customerFormValues({ employmentType: 'Salary', existingEmi: -1 }), false)).toHaveProperty('existingEmi');
  });
});
