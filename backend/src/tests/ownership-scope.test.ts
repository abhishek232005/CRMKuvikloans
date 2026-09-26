import { describe, expect, it, vi } from 'vitest';
import { scopeApplications, scopeCustomers, scopeLeads } from '../services/ownership-scope';

function query() {
  return { andWhere: vi.fn() } as never;
}

describe('CRM ownership scopes', () => {
  const employee = { id: 'employee-1', email: 'employee@example.com', roles: ['sales_executive'], permissions: [] };

  it('limits employee customers to creator or assigned employee', () => {
    const qb = query();
    scopeCustomers(qb, employee);
    expect((qb as any).andWhere).toHaveBeenCalledWith('(customer.created_by_user_id = :viewerId OR customer.assigned_rm_id = :viewerId)', { viewerId: employee.id });
  });

  it('limits employee leads and applications to assigned or customer-owned records', () => {
    const lead = query(); const application = query();
    scopeLeads(lead, employee); scopeApplications(application, employee);
    expect((lead as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('lead.assigned_to_id'), { viewerId: employee.id });
    expect((application as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('application.assigned_rm_id'), { viewerId: employee.id });
  });

  it('leaves complete CRM access to super admins and explicit view-all roles', () => {
    for (const auth of [
      { ...employee, roles: ['super_admin'] },
      { ...employee, permissions: ['customers.view_all', 'leads.view_all', 'applications.view_all'] },
    ]) {
      const customer = query(); const lead = query(); const application = query();
      scopeCustomers(customer, auth); scopeLeads(lead, auth); scopeApplications(application, auth);
      expect((customer as any).andWhere).not.toHaveBeenCalled();
      expect((lead as any).andWhere).not.toHaveBeenCalled();
      expect((application as any).andWhere).not.toHaveBeenCalled();
    }
  });
});
