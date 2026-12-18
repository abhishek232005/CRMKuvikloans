import { describe, expect, it } from 'vitest';
import { canExportCrmRecords } from './crm-export-access';

describe('CRM Excel export visibility', () => {
  it.each(['super_admin', 'master_admin'])('allows %s', role => expect(canExportCrmRecords([role])).toBe(true));
  it.each(['sales_executive', 'sales_manager', 'business_head', 'credit_operations'])('hides exports from %s', role => expect(canExportCrmRecords([role])).toBe(false));
  it('requires one of the two admin roles even when other permissions are present', () => {
    expect(canExportCrmRecords(undefined)).toBe(false);
    expect(canExportCrmRecords(['customers.view_all', 'leads.view_all'])).toBe(false);
  });
});
