import { describe, expect, it } from 'vitest';
import { CUSTOMER_EMPLOYMENT_TYPES, customerCreateInput, customerInput } from '../validation/customer.validation';

describe('Customer employment validation', () => {
  it('requires Customer intake and Lead reference fields on create', () => {
    expect(customerInput.safeParse({ fullName: 'Customer Test', mobile: '9876543210' }).success).toBe(true);
    const valid = { fullName: 'Customer Test', mobile: '9876543210', employmentType: 'Salary', sourceId: '11111111-1111-4111-8111-111111111111', campaignId: '22222222-2222-4222-8222-222222222222', preferredProductId: '33333333-3333-4333-8333-333333333333', requestedLoanAmount: 100000 };
    expect(customerCreateInput.safeParse(valid).success).toBe(true);
    expect(customerCreateInput.safeParse({ ...valid, campaignId: undefined }).success).toBe(false);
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
