import { describe, expect, it, vi } from 'vitest';
import { PANKAJ_VISIBLE_EMPLOYEE_EMAILS, scopeApplications, scopeCustomers, scopeLeads } from '../services/ownership-scope';

function query() {
  return { andWhere: vi.fn() } as never;
}

describe('CRM ownership scopes', () => {
  const employee = { id: 'employee-1', email: 'employee@example.com', roles: ['sales_executive'], permissions: [] };

  it('limits employee customers to creator, assignee, or a manager-owned team member', () => {
    const qb = query();
    scopeCustomers(qb, employee);
    expect((qb as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('customer.created_by_user_id'), { viewerId: employee.id });
    expect((qb as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('team.manager_user_id'), { viewerId: employee.id });
  });

  it('limits employee leads to their own creator or assignee ownership and explicitly shared records', () => {
    const lead = query(); const application = query();
    scopeLeads(lead, employee); scopeApplications(application, employee);
    expect((lead as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('lead.assigned_to_id'), { viewerId: employee.id });
    expect((lead as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('lead.created_by_user_id'), { viewerId: employee.id });
    expect((lead as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('leadShare.shared_to_id'), { viewerId: employee.id });
    expect((lead as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('leadShare.shared_by_id'), { viewerId: employee.id });
    const leadOwnershipClause = (lead as any).andWhere.mock.calls[0][0] as string;
    expect(leadOwnershipClause).not.toContain('customer.created_by_user_id');
    expect(leadOwnershipClause).not.toContain('customer.assigned_rm_id');
    expect((application as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('application.assigned_rm_id'), { viewerId: employee.id });
  });

  it('leaves complete CRM access to super admins and explicit view-all roles', () => {
    for (const auth of [
      { ...employee, roles: ['super_admin'] },
      { ...employee, roles: ['master_admin'] },
      { ...employee, permissions: ['customers.view_all', 'leads.view_all', 'applications.view_all'] },
    ]) {
      const customer = query(); const lead = query(); const application = query();
      scopeCustomers(customer, auth); scopeLeads(lead, auth); scopeApplications(application, auth);
      expect((customer as any).andWhere).not.toHaveBeenCalled();
      expect((lead as any).andWhere).not.toHaveBeenCalled();
      expect((application as any).andWhere).not.toHaveBeenCalled();
    }
  });

  it('restricts Pankaj to the named employee ownership set and explicitly excludes director-owned leads', () => {
    const pankaj = { ...employee, email: 'Pankaj.Kumawat@KuvikLoans.com', roles: ['area_sales_manager'], permissions: ['customers.view_all', 'leads.view_all'] };
    const customer = query(); const lead = query();
    scopeCustomers(customer, pankaj); scopeLeads(lead, pankaj);
    expect(PANKAJ_VISIBLE_EMPLOYEE_EMAILS).toEqual([
      'jyoti@kuvikloans.com',
      'tamnnaojwani@kuvikloans.com',
      'radha.koli@kuvikloans.com',
      'anil@kuvikloans.com',
      'divya@kuvikloans.com',
      'sahil.sain@kuvikloans.com',
      'disha.sanwariya@kuvikloans.com',
      'fardeen@kuvikloans.com',
    ]);
    expect((customer as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('allowedOwner.email'), expect.objectContaining({ pankajVisibleEmployees: PANKAJ_VISIBLE_EMPLOYEE_EMAILS }));
    expect((customer as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('excludedDirector.email'), { pankajExcludedDirectors: ['vivekadmin@gmail.com', 'kunalreniwal@kuvikloans.com'] });
    expect((lead as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('excludedDirector.email'), { pankajExcludedDirectors: ['vivekadmin@gmail.com', 'kunalreniwal@kuvikloans.com'] });
    expect((lead as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('pankajVisibleEmployees'), expect.any(Object));
  });

  it('allows Pankaj to access records he owns while preserving director exclusions', () => {
    const pankaj = { ...employee, id: 'pankaj-id', email: 'pankaj.kumawat@kuvikloans.com', roles: ['area_sales_manager'], permissions: ['customers.view', 'leads.view'] };
    const customer = query(); const lead = query();
    scopeCustomers(customer, pankaj); scopeLeads(lead, pankaj);

    expect((customer as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('customer.created_by_user_id = :pankajUserId'), expect.objectContaining({ pankajUserId: 'pankaj-id' }));
    expect((lead as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('lead.assigned_to_id = :pankajUserId'), expect.objectContaining({ pankajUserId: 'pankaj-id' }));
    expect((customer as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('excludedDirector.email'), expect.any(Object));
    expect((lead as any).andWhere).toHaveBeenCalledWith(expect.stringContaining('excludedDirector.email'), expect.any(Object));
  });
});
