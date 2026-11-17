import { describe, expect, it } from 'vitest';
import { getNavigation } from './AppLayout';

describe('role navigation', () => {
  it('shows only Customers and Leads when those are the only page permissions', () => {
    const granted = new Set(['customers.view', 'customers.create', 'customers.update', 'leads.view', 'leads.create', 'leads.update', 'leads.share']);
    const items = getNavigation(permission => granted.has(permission), false, false);
    expect(items).toEqual([
      { to: '/customers', label: 'Customers' },
      { to: '/leads', label: 'Leads' },
    ]);
  });

  it('shows Eligibility and Dashboard only with their explicit permissions', () => {
    const granted = new Set(['leads.view', 'eligibility.view', 'reports.view']);
    const items = getNavigation(permission => granted.has(permission), false, false);
    expect(items.map(item => item.to)).toEqual(['/dashboard', '/leads', '/eligibility']);
  });

  it('keeps Team Performance separate from the operational dashboard for admins', () => {
    const granted = new Set(['reports.view', 'customers.view']);
    const items = getNavigation(permission => granted.has(permission), false, true);
    expect(items.slice(0, 3)).toEqual([
      { to: '/dashboard', label: 'Dashboard' },
      { to: '/team-performance', label: 'Team Performance' },
      { to: '/customers', label: 'Customers' },
    ]);
  });
});
