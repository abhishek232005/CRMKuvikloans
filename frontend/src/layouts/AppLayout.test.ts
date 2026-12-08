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

  it('places Calling between Customers and Leads for an authorized employee', () => {
    const granted = new Set(['customers.view', 'calling.queue.view', 'leads.view']);
    const items = getNavigation(permission => granted.has(permission), true, false);
    expect(items.map(item => item.to)).toEqual(['/dashboard', '/customers', '/calling', '/leads']);
  });

  it('shows Calling to callback/history-only operational users', () => {
    const granted = new Set(['customers.view', 'calling.campaigns.view', 'calling.callbacks.manage', 'calling.history.view']);
    const items = getNavigation(permission => granted.has(permission), false, false);
    expect(items.map(item => item.to)).toContain('/calling');
  });

  it('shows Calling to both full-access organization-admin roles with the same permission set', () => {
    const callingPermissions = new Set(['calling.queue.view', 'calling.assign', 'calling.reports.view', 'calling.callbacks.manage']);
    const can = (permission: string) => callingPermissions.has(permission);
    const items = getNavigation(can, false, true);
    expect(items.find(item => item.to === '/calling')).toEqual({ to: '/calling', label: 'Calling' });
  });

  it('does not expose Calling to a generic admin role without Calling permissions', () => {
    const items = getNavigation(() => false, false, false);
    expect(items.map(item => item.to)).not.toContain('/calling');
  });
});
