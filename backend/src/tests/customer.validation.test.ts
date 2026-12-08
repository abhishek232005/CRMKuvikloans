import { describe, expect, it } from 'vitest';
import { CUSTOMER_EMPLOYMENT_TYPES, CUSTOMER_FOLLOW_UP_STATUSES, CUSTOMER_LOAN_TYPES, customerCreateInput, customerInput, customerUpdateInput } from '../validation/customer.validation';

describe('Customer employment validation', () => {
  it('requires Customer intake and Lead reference fields on create', () => {
    expect(customerInput.safeParse({ fullName: 'Customer Test', mobile: '9876543210' }).success).toBe(true);
    const valid = { fullName: 'Customer Test', mobile: '9876543210', employmentType: 'Salary', leadSourceType: 'Employed', employeeName: 'Pankaj Kumawat', preferredLoanType: 'Personal Loan', requestedLoanAmount: 100000, followUpType: 'Meeting / Discussion', currentStatus: 'First Meeting Pending' };
    expect(customerCreateInput.safeParse(valid).success).toBe(true);
    expect(customerCreateInput.safeParse({ ...valid, mobile: '12345678901' }).success).toBe(false);
    expect(customerCreateInput.safeParse({ ...valid, leadSourceType: 'Connected', employeeName: undefined, channelName: 'Friend' }).success).toBe(true);
    expect(customerCreateInput.safeParse({ ...valid, leadSourceType: 'Connected', employeeName: undefined, channelName: '   ' }).success).toBe(false);
    expect(customerCreateInput.safeParse({ ...valid, leadSourceType: 'Connected', employeeName: undefined, channelName: undefined }).success).toBe(false);
    expect(customerCreateInput.safeParse({ ...valid, leadSourceType: 'Online', employeeName: undefined }).success).toBe(false);
    expect(customerCreateInput.safeParse({ ...valid, leadSourceType: 'Online', employeeName: undefined, onlineSourceName: 'Google' }).success).toBe(true);
    expect(customerCreateInput.safeParse({ ...valid, leadSourceType: 'Branch', employeeName: undefined, channelName: 'Pune Central' }).success).toBe(true);
    expect(customerCreateInput.safeParse({ ...valid, leadSourceType: 'Branch', employeeName: undefined, channelName: '  ' }).success).toBe(false);
    expect(customerCreateInput.safeParse({ ...valid, leadSourceType: 'DSA', employeeName: undefined, channelName: 'North Star Finance' }).success).toBe(true);
    expect(customerCreateInput.safeParse({ ...valid, leadSourceType: 'DSA', employeeName: undefined }).success).toBe(false);
    expect(customerUpdateInput.safeParse({ leadSourceType: 'Branch', channelName: 'Pune Central' }).success).toBe(true);
    expect(customerUpdateInput.safeParse({ leadSourceType: 'DSA', channelName: '' }).success).toBe(false);
  });

  it('validates workflow status against the selected follow-up type on create and update', () => {
    for (const [followUpType, currentStatuses] of Object.entries(CUSTOMER_FOLLOW_UP_STATUSES)) {
      expect(customerCreateInput.safeParse({ fullName: 'Customer Test', mobile: '9876543210', employmentType: 'Salary', leadSourceType: 'Connected', channelName: 'Referral', preferredLoanType: 'Personal Loan', requestedLoanAmount: 1000, followUpType, currentStatus: currentStatuses[0] }).success).toBe(true);
    }
    expect(customerUpdateInput.safeParse({ followUpType: 'Documents', currentStatus: 'Login Pending' }).success).toBe(false);
    expect(customerUpdateInput.safeParse({ followUpType: 'Documents' }).success).toBe(false);
    for (const currentStatus of ['Part Disbursement', 'Fully Disbursement']) {
      expect(customerCreateInput.safeParse({ fullName: 'Customer Test', mobile: '9876543210', employmentType: 'Salary', leadSourceType: 'Connected', channelName: 'Referral', preferredLoanType: 'Personal Loan', requestedLoanAmount: 1000, followUpType: 'Disbursement', currentStatus }).success).toBe(currentStatus !== 'Fully Disbursement');
      expect(customerUpdateInput.safeParse({ followUpType: 'Disbursement', currentStatus }).success).toBe(true);
    }
    expect(customerCreateInput.safeParse({ fullName: 'Customer Test', mobile: '9876543210', employmentType: 'Salary', leadSourceType: 'Connected', channelName: 'Referral', preferredLoanType: 'Personal Loan', requestedLoanAmount: 1000, followUpType: 'Sanction', currentStatus: 'Sanction Accepted' }).success).toBe(false);
    expect(customerUpdateInput.safeParse({ followUpType: 'Sanction', currentStatus: 'Sanction Accepted' }).success).toBe(false);
  });

  it('accepts exactly the supported customer loan types and requires a custom name for Other', () => {
    expect(CUSTOMER_LOAN_TYPES).toEqual(['Personal Loan', 'Business Loan', 'Home Loan', 'LAP / Mortgage Loan', 'Professional Loan', 'CC / OD / Working Capital', 'Commercial Purchase Loan', 'New Car Loan', 'Used Car Loan', 'Insurance', 'Credit Card', 'Other']);
    expect(customerCreateInput.safeParse({ fullName: 'Customer Test', mobile: '9876543210', employmentType: 'Salary', leadSourceType: 'Connected', channelName: 'Referral', preferredLoanType: 'Used Car Loan', requestedLoanAmount: 1000, followUpType: 'Documents', currentStatus: 'Documents Pending' }).success).toBe(true);
    expect(customerCreateInput.safeParse({ fullName: 'Customer Test', mobile: '9876543210', employmentType: 'Salary', leadSourceType: 'Connected', channelName: 'Referral', preferredLoanType: 'Old Product', requestedLoanAmount: 1000, followUpType: 'Documents', currentStatus: 'Documents Pending' }).success).toBe(false);
    expect(customerUpdateInput.safeParse({ preferredLoanType: 'Other' }).success).toBe(false);
    expect(customerUpdateInput.safeParse({ preferredLoanType: 'Other', loanPurpose: 'Agriculture Loan' }).success).toBe(true);
  });

  it('keeps updates partial while validating supplied values', () => {
    expect(customerInput.partial().safeParse({}).success).toBe(true);
    expect(customerInput.partial().safeParse({ fullName: 'X' }).success).toBe(false);
  });

  it('accepts only the supported employment types', () => {
    for (const employmentType of CUSTOMER_EMPLOYMENT_TYPES) {
      expect(customerInput.safeParse({ fullName: 'Customer Test', mobile: '9876543210', employmentType }).success).toBe(true);
    }
    expect(customerInput.safeParse({ fullName: 'Customer Test', mobile: '9876543210', employmentType: 'Perfoy' }).success).toBe(false);
  });

  it('validates optional employment and separate business identifiers', () => {
    const valid = customerInput.safeParse({
      fullName: 'Customer Test', mobile: '9876543210', employmentType: 'Self Employed',
      organizationName: 'QA Business', businessAddress: 'Business address',
      gstDetails: 'GSTIN-123', msmeDetails: 'UDYAM-456',
    });
    expect(valid.success).toBe(true);
    expect(customerInput.safeParse({ fullName: 'Customer Test', mobile: '9876543210', monthlyIncome: -1 }).success).toBe(false);
    expect(customerInput.safeParse({ fullName: 'Customer Test', mobile: '9876543210', gstDetails: 'GSTIN-123', msmeDetails: 'UDYAM-456' }).success).toBe(true);
  });

  it('validates professional type and registration number fields', () => {
    const professional = { fullName: 'Customer Test', mobile: '9876543210', employmentType: 'Professional', professionalType: 'Doctor', registrationNumber: 'MED-123', businessVintageMonths: 24, netReceipt: 150000, existingEmi: 30000 };
    expect(customerInput.safeParse(professional).success).toBe(true);
    expect(customerInput.safeParse({ ...professional, professionalType: 'Bank' }).success).toBe(false);
    expect(customerInput.safeParse({ ...professional, businessVintageMonths: -1 }).success).toBe(false);
    expect(customerInput.safeParse({ ...professional, existingEmi: -1 }).success).toBe(false);
  });

  it('does not accept client-controlled ownership or lifecycle fields as persisted input', () => {
    const parsed = customerInput.parse({
      fullName: 'Customer Test', mobile: '9876543210', createdByUserId: 'spoofed-user', createdBy: 'spoofed-user', lifecycleStatus: 'ACTIVE',
    });
    expect(parsed).not.toHaveProperty('createdByUserId');
    expect(parsed).not.toHaveProperty('createdBy');
    expect(parsed.lifecycleStatus).toBe('ACTIVE');
  });
});
