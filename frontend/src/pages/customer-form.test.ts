import { describe, expect, it } from 'vitest';
import { customerFormValues, customerPayload, employmentTypes, followUpStatuses, loanTypes, validateCustomerForm } from './customer-form';

describe('Customer intake form', () => {
  it('uses only the approved employment types', () => {
    expect(employmentTypes).toEqual(['Salary', 'Professional', 'Self Employed']);
  });

  it('exposes the approved loan types and dependent follow-up status lists', () => {
    expect(loanTypes).toEqual(['Personal Loan', 'Business Loan', 'Home Loan', 'LAP / Mortgage Loan', 'Professional Loan', 'CC / OD / Working Capital', 'Commercial Purchase Loan', 'New Car Loan', 'Used Car Loan', 'Insurance', 'Credit Card', 'Other']);
    expect(followUpStatuses['Meeting / Discussion']).toContain('First Meeting Pending');
    expect(followUpStatuses['Rejected / Rework']).toContain('Customer Withdrawn');
    expect(followUpStatuses.Disbursement).toEqual(['Disbursement Pending', 'Part Disbursement', 'Fully Disbursement']);
    expect(followUpStatuses.Sanction).not.toContain('Sanction Accepted');
  });

  it('requires a follow-up type and only accepts statuses belonging to it', () => {
    const values = customerFormValues({ followUpType: 'Documents', currentStatus: 'Login Pending' });
    expect(validateCustomerForm(values, false)).toHaveProperty('currentStatus');
    values.currentStatus = 'Documents Pending';
    expect(validateCustomerForm(values, false)).not.toHaveProperty('currentStatus');
    expect(customerPayload(values, false)).toMatchObject({ followUpType: 'Documents', currentStatus: 'Documents Pending' });
  });

  it('requires the lead intake fields on create', () => {
    const errors = validateCustomerForm(customerFormValues(), false);
    expect(errors).toMatchObject({ fullName: expect.any(String), mobile: expect.any(String), employmentType: expect.any(String), requestedLoanAmount: expect.any(String), preferredLoanType: expect.any(String), leadSourceType: expect.any(String) });
  });

  it('builds a salary payload without removed fields', () => {
    const values = customerFormValues({ fullName: 'Customer QA', mobile: '9876543210', employmentType: 'Salary', organizationName: 'Kuvik', monthlyIncome: 50000, existingEmi: 12000, workLocation: 'Pune', requestedLoanAmount: 200000, preferredProductId: '11111111-1111-4111-8111-111111111111', leadSourceType: 'Connected', channelName: 'Referral' });
    const payload = customerPayload(values, false);
    expect(payload).toMatchObject({ employmentType: 'Salary', organizationName: 'Kuvik', monthlyIncome: 50000, existingEmi: 12000 });
    expect(payload).not.toHaveProperty('documentPending');
    expect(payload).not.toHaveProperty('alternateMobile');
    expect(payload).not.toHaveProperty('annualIncome');
    expect(payload).not.toHaveProperty('occupation');
    expect(payload).not.toHaveProperty('campaignId');
    expect(payload).toHaveProperty('channelName', 'Referral');
  });

  it('accepts Channel (Connected) as the selected lead source and requires its channel name', () => {
    const values = customerFormValues({
      fullName: 'Customer QA', mobile: '9876543210', employmentType: 'Salary',
      requestedLoanAmount: '200000', preferredLoanType: 'Personal Loan',
      followUpType: 'Documents', currentStatus: 'Documents Pending', leadSourceType: 'Connected',
    });
    expect(validateCustomerForm(values, false)).not.toHaveProperty('leadSourceType');
    expect(validateCustomerForm(values, false)).toHaveProperty('channelName');
    values.channelName = 'Referral';
    expect(validateCustomerForm(values, false)).not.toHaveProperty('leadSourceType');
    expect(validateCustomerForm(values, false)).not.toHaveProperty('channelName');
    expect(customerPayload(values, false)).toMatchObject({ leadSourceType: 'Connected', channelName: 'Referral' });
  });

  it('keeps Online source and dependent custom source validation intact', () => {
    const values = customerFormValues({ leadSourceType: 'Online', onlineSourceName: 'Other' });
    expect(validateCustomerForm(values, false)).not.toHaveProperty('leadSourceType');
    expect(validateCustomerForm(values, false)).toHaveProperty('onlineSourceOther');
    values.onlineSourceOther = 'Campaign';
    expect(validateCustomerForm(values, false)).not.toHaveProperty('onlineSourceName');
    expect(validateCustomerForm(values, false)).not.toHaveProperty('onlineSourceOther');
  });

  it('requires and persists Branch and DSA names through the existing source detail field', () => {
    const branch = customerFormValues({ leadSourceType: 'Branch' });
    expect(validateCustomerForm(branch, false)).toHaveProperty('branchName');
    branch.branchName = 'Pune Central';
    expect(validateCustomerForm(branch, false)).not.toHaveProperty('branchName');
    expect(customerPayload(branch, false)).toMatchObject({ leadSourceType: 'Branch', channelName: 'Pune Central' });

    const dsa = customerFormValues({ leadSourceType: 'DSA' });
    expect(validateCustomerForm(dsa, false)).toHaveProperty('dsaName');
    dsa.dsaName = 'North Star Finance';
    expect(validateCustomerForm(dsa, false)).not.toHaveProperty('dsaName');
    expect(customerPayload(dsa, false)).toMatchObject({ leadSourceType: 'DSA', channelName: 'North Star Finance' });
  });

  it('keeps an existing employee name when the active directory no longer lists it', () => {
    expect(customerFormValues({ leadSourceType: 'Employed', employeeName: 'Historical Employee' })).toMatchObject({ leadSourceType: 'Employed', employeeName: 'Historical Employee' });
  });

  it('maps professional-only financial fields without exposing removed fields', () => {
    const values = customerFormValues({ employmentType: 'Professional', professionalType: 'CA', registrationNumber: 'CA-12345', businessAddress: 'Office address', businessVintageMonths: 36, netReceipt: 125000, existingEmi: 25000, lifecycleStatus: 'REJECTED' });
    const payload = customerPayload(values, true);
    expect(payload).toMatchObject({ professionalType: 'CA', registrationNumber: 'CA-12345', businessAddress: 'Office address', businessVintageMonths: 36, netReceipt: 125000, existingEmi: 25000 });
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

  it('requires and sends a custom loan name for Other', () => {
    const values = customerFormValues({ preferredLoanType: 'Other', otherLoanName: '' });
    expect(validateCustomerForm(values, false)).toHaveProperty('otherLoanName');
    values.otherLoanName = 'Agriculture Loan';
    expect(validateCustomerForm(values, false)).not.toHaveProperty('otherLoanName');
    expect(customerPayload(values, false)).toHaveProperty('loanPurpose', 'Agriculture Loan');
  });

  it('requires a custom loan name when editing a customer to Other', () => {
    const values = customerFormValues({ preferredLoanType: 'Other' });
    expect(validateCustomerForm(values, true)).toHaveProperty('otherLoanName');
    values.otherLoanName = 'Agriculture Loan';
    expect(validateCustomerForm(values, true)).not.toHaveProperty('otherLoanName');
    expect(customerPayload(values, true)).toHaveProperty('loanPurpose', 'Agriculture Loan');
  });

  it('sends the selected loan type independently of the Product catalog', () => {
    const values = customerFormValues({ preferredLoanType: 'Used Car Loan' });
    expect(customerPayload(values, false)).toHaveProperty('preferredLoanType', 'Used Car Loan');
    expect(customerPayload(values, false)).not.toHaveProperty('preferredProductId');
    values.preferredLoanType = 'Old Catalog Option';
    expect(validateCustomerForm(values, false)).toHaveProperty('preferredLoanType');
  });

  it('rejects a negative existing EMI', () => {
    expect(validateCustomerForm(customerFormValues({ employmentType: 'Salary', existingEmi: -1 }), false)).toHaveProperty('existingEmi');
  });

  it('rejects mobiles outside exactly ten digits', () => {
    expect(validateCustomerForm(customerFormValues({ mobile: '12345678901' }), false)).toHaveProperty('mobile');
    expect(validateCustomerForm(customerFormValues({ mobile: '123456789' }), false)).toHaveProperty('mobile');
  });
});
