import { describe, expect, it, vi } from 'vitest';
import { isCallingOnlyCustomer, onlyCrmCustomers } from '../services/crm-customer-scope';

describe('CRM customer provenance scope', () => {
  it('excludes a newly imported Calling contact until the CRM intake workflow adds its lead', () => {
    expect(isCallingOnlyCustomer({ customerCreatedAt: '2026-12-01T10:00:00Z', firstImportAt: '2026-12-01T09:00:00Z' })).toBe(true);
  });

  it('keeps an existing CRM customer reused by a later Calling import', () => {
    expect(isCallingOnlyCustomer({ customerCreatedAt: '2026-11-30T10:00:00Z', firstImportAt: '2026-12-01T09:00:00Z' })).toBe(false);
  });

  it('counts a Calling contact once promoted through CRM intake', () => {
    expect(isCallingOnlyCustomer({ customerCreatedAt: '2026-12-01T10:00:00Z', firstImportAt: '2026-12-01T09:00:00Z', intakeLeadId: 'lead-1' })).toBe(false);
  });

  it('adds a relation-based exclusion without hardcoded identities or customer field matching', () => {
    const andWhere = vi.fn().mockReturnThis();
    const query = { andWhere } as never;
    onlyCrmCustomers(query);
    expect(andWhere).toHaveBeenCalledOnce();
    const [predicate] = andWhere.mock.calls[0];
    expect(predicate).toContain('calling_campaign_customers');
    expect(predicate).toContain('calling_import_batches');
    expect(predicate).toContain('customer.intake_lead_id IS NULL');
    expect(predicate).toContain('customer.created_at >= callingBatch.created_at');
    expect(predicate).not.toMatch(/full_name|mobile|email|employee|campaign code/i);
    expect(predicate).not.toContain('callingBatch.status');
  });
});
