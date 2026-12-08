import { Link, NavLink, Outlet } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/client';
import { useEffect, useState } from 'react';
import type { ToastKind } from '../components/toast';

export type NavigationItem = { to: string; label: string };
export function getNavigation(can: (permission: string) => boolean, employee: boolean, isAdmin: boolean): NavigationItem[] {
  if (employee) return [
    { to: '/dashboard', label: 'My Performance' },
    ...(can('customers.view') ? [{ to: '/customers', label: 'Customers' }] : []),
    ...(['calling.campaigns.view', 'calling.queue.view', 'calling.assign', 'calling.reports.view', 'calling.callbacks.manage', 'calling.history.view'].some(can) ? [{ to: '/calling', label: 'Calling' }] : []),
    ...(can('leads.view') ? [{ to: '/leads', label: 'Leads' }] : []),
  ];
  return [
    ...(can('reports.view') ? [{ to: '/dashboard', label: 'Dashboard' }] : []),
    ...(isAdmin ? [{ to: '/team-performance', label: 'Team Performance' }] : []),
    ...(can('customers.view') ? [{ to: '/customers', label: 'Customers' }] : []),
    ...(['calling.campaigns.view', 'calling.queue.view', 'calling.assign', 'calling.reports.view', 'calling.callbacks.manage', 'calling.history.view'].some(can) ? [{ to: '/calling', label: 'Calling' }] : []),
    ...(can('leads.view') ? [{ to: '/leads', label: 'Leads' }] : []),
    ...(can('eligibility.view') ? [{ to: '/eligibility', label: 'Eligibility' }] : []),
    ...(can('applications.view') ? [{ to: '/applications', label: 'Applications' }] : []),
    ...(can('products.manage') ? [{ to: '/products', label: 'Products' }] : []),
    ...(can('lenders.manage') ? [{ to: '/lenders', label: 'Lenders' }] : []),
    ...(can('documents.view') ? [{ to: '/documents', label: 'Documents' }] : []),
    ...(can('users.view') ? [{ to: '/users', label: 'Users' }] : []),
    ...(can('roles.view') ? [{ to: '/roles', label: 'Roles & Permissions' }] : []),
    ...(isAdmin ? [{ to: '/settings', label: 'Settings' }] : []),
  ];
}

export function AppLayout() {
  const [toast, setToast] = useState<{ message: string; kind: ToastKind } | null>(null);
  useEffect(() => {
    const show = (event: Event) => { const detail = (event as CustomEvent<{ message: string; kind: ToastKind }>).detail; setToast(detail); window.setTimeout(() => setToast(current => current === detail ? null : current), 4000); };
    window.addEventListener('crm:toast', show); return () => window.removeEventListener('crm:toast', show);
  }, []);
  const { user, logout, can } = useAuth();
  const pankajRestricted = user?.email.toLowerCase() === 'pankaj.kumawat@kuvikloans.com';
  const employee = Boolean(user && !user.roles.some(role => ['super_admin', 'master_admin'].includes(role)));
  const isAdmin = Boolean(user?.roles.some(role => ['super_admin', 'master_admin'].includes(role)));
  const notifications = useQuery({ queryKey: ['my-notifications'], queryFn: async () => (await api.get('/notifications')).data.data as Array<{ id: string; title: string; body: string; isRead: boolean; createdAt: string }>, enabled: Boolean(user) && isAdmin });
  const unread = notifications.data?.filter(item => !item.isRead).length ?? 0;
  const navigation = getNavigation(can, employee, isAdmin);
  return <div className="min-h-screen bg-[#f3f6ff] text-slate-800">{toast && <div role={toast.kind === 'error' ? 'alert' : 'status'} className={`fixed right-4 top-4 z-50 max-w-[calc(100vw-2rem)] rounded-xl px-5 py-3 text-sm font-medium text-white shadow-lg sm:right-6 sm:top-6 ${toast.kind === 'success' ? 'bg-emerald-700' : 'bg-rose-700'}`}>{toast.message}</div>}
    <aside className="hidden lg:fixed lg:inset-y-0 lg:z-20 lg:flex lg:w-48 xl:w-52 lg:flex-col bg-gradient-to-b from-[#101a3b] to-[#101b3e] px-3 py-6 text-white shadow-xl">
      <Link to={employee ? '/customers' : '/dashboard'} className="flex items-center gap-2 px-2 text-xl font-extrabold tracking-tight"><span aria-hidden="true" className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-cyan-400 to-blue-600 text-lg">K</span><span>Kuvik<small className="block text-[10px] font-medium tracking-[.18em] text-slate-300">SOLUTIONS</small></span></Link>
      <p className="mt-1 pl-[3.25rem] text-[10px] text-slate-400">Distribution CRM</p>
      <nav className="mt-8 space-y-1">{navigation.map((item, index) => <NavLink key={item.to} to={item.to} className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${isActive ? 'bg-gradient-to-r from-blue-600 to-blue-500 text-white shadow-lg shadow-blue-950/30' : 'text-slate-200 hover:bg-white/10'}`}><span aria-hidden="true" className="grid h-6 w-6 place-items-center text-base text-current">{['⌂','◉','♧','▤','◇','▣','◈','▧','▣','♙','⚙'][index % 11]}</span>{item.label}</NavLink>)}</nav>
      <div className="mt-auto border-t border-white/10 pt-4"><div className="flex items-center gap-2 px-2"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-blue-500/30 text-xs font-bold ring-2 ring-emerald-400">{(user?.firstName?.[0] ?? user?.email?.[0] ?? 'U').toUpperCase()}{user?.lastName?.[0]?.toUpperCase() ?? ''}</span><div className="min-w-0"><p className="truncate text-xs font-semibold">{user?.firstName ? `${user.firstName} ${user.lastName ?? ''}` : user?.email}</p><p className="truncate text-[10px] text-slate-400">{user?.roles.join(', ')}</p></div></div></div>
    </aside>
    <main className="min-w-0 lg:ml-48 xl:ml-52"><header className="sticky top-0 z-10 flex min-h-[72px] items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-4 py-3 backdrop-blur sm:px-6 lg:px-8"><Link to={employee ? '/customers' : '/dashboard'} className="flex items-center gap-2 text-base font-extrabold tracking-tight text-brand lg:hidden"><span className="grid h-8 w-8 place-items-center rounded-lg bg-blue-600 text-white">K</span>Kuvik Loans</Link><div className="hidden min-w-0 lg:block"><p className="truncate text-sm font-semibold text-slate-900">{user?.email}</p><p className="truncate text-xs text-slate-500">{user?.roles.join(', ')}</p></div><div className="ml-auto flex items-center gap-2">{isAdmin && <details className="relative"><summary className="min-h-10 cursor-pointer list-none rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold shadow-sm hover:bg-slate-50">Notifications{unread ? ` (${unread})` : ''}</summary><div className="absolute right-0 z-20 mt-2 max-h-80 w-[min(20rem,calc(100vw-2rem))] overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-xl">{notifications.isLoading ? <p className="p-3 text-sm text-slate-500">Loading...</p> : notifications.isError ? <p className="p-3 text-sm text-rose-700">Unable to load notifications.</p> : notifications.data?.length ? notifications.data.map(item => <button className={`block w-full rounded-lg p-3 text-left text-sm ${item.isRead ? 'bg-white' : 'bg-cyan-50'}`} key={item.id} onClick={() => { if (!item.isRead) void api.patch(`/notifications/${item.id}/read`).then(() => notifications.refetch()); }}><p className="font-medium">{item.title}</p><p className="mt-1 text-slate-600">{item.body}</p></button>) : <p className="p-3 text-sm text-slate-500">No notifications.</p>}</div></details>}<button onClick={() => void logout()} className="min-h-10 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold shadow-sm hover:bg-slate-50">Sign out</button></div></header><nav aria-label="Main navigation" className="sticky top-[72px] z-10 flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 lg:hidden">{navigation.map(item => <NavLink key={item.to} to={item.to} className={({ isActive }) => `min-h-10 shrink-0 rounded-lg px-3 py-2 text-sm font-medium ${isActive ? 'bg-blue-50 text-brand' : 'text-slate-600 hover:bg-slate-50'}`}>{item.label}</NavLink>)}</nav><div className="min-w-0 p-3 sm:p-5 lg:p-7"><Outlet /></div></main></div>;
}
