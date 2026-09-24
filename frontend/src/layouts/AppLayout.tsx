import { Link, NavLink, Outlet } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { api } from '../api/client';
import { useEffect, useState } from 'react';
import type { ToastKind } from '../components/toast';

export function AppLayout() {
  const [toast, setToast] = useState<{ message: string; kind: ToastKind } | null>(null);
  useEffect(() => {
    const show = (event: Event) => { const detail = (event as CustomEvent<{ message: string; kind: ToastKind }>).detail; setToast(detail); window.setTimeout(() => setToast(current => current === detail ? null : current), 4000); };
    window.addEventListener('crm:toast', show); return () => window.removeEventListener('crm:toast', show);
  }, []);
  const { user, logout, can } = useAuth();
  const notifications = useQuery({ queryKey: ['my-notifications'], queryFn: async () => (await api.get('/notifications')).data.data as Array<{ id: string; title: string; body: string; isRead: boolean; createdAt: string }>, enabled: Boolean(user) });
  const unread = notifications.data?.filter(item => !item.isRead).length ?? 0;
  const navigation = [
    { to: '/dashboard', label: 'Dashboard' },
    ...(can('customers.view') ? [{ to: '/customers', label: 'Customers' }] : []),
    ...(can('leads.view') ? [{ to: '/leads', label: 'Leads' }, { to: '/eligibility', label: 'Eligibility' }] : []),
    ...(can('applications.view') ? [{ to: '/applications', label: 'Applications' }] : []),
    ...(can('products.manage') ? [{ to: '/products', label: 'Products' }] : []),
    ...(can('lenders.manage') ? [{ to: '/lenders', label: 'Lenders' }] : []),
    ...(can('documents.view') ? [{ to: '/documents', label: 'Documents' }] : []),
    ...(can('users.view') ? [{ to: '/users', label: 'Users' }] : []),
    ...(can('roles.view') ? [{ to: '/roles', label: 'Roles & Permissions' }] : []),
    { to: '/settings', label: 'Settings' },
  ];
  return <div className="min-h-screen bg-slate-50">{toast && <div role={toast.kind === 'error' ? 'alert' : 'status'} className={`fixed right-6 top-6 z-50 rounded-lg px-5 py-3 text-sm font-medium text-white shadow-lg ${toast.kind === 'success' ? 'bg-emerald-700' : 'bg-rose-700'}`}>{toast.message}</div>}<aside className="fixed inset-y-0 w-60 bg-brand p-6 text-white"><Link to="/dashboard" className="text-xl font-bold">Kuvik Loans</Link><p className="mt-1 text-xs text-slate-300">Distribution CRM</p><nav className="mt-10 space-y-2">{navigation.map(item => <NavLink key={item.to} to={item.to} className={({ isActive }) => `block rounded px-3 py-2 ${isActive ? 'bg-white/15' : 'hover:bg-white/10'}`}>{item.label}</NavLink>)}</nav></aside><main className="ml-60"><header className="flex items-center justify-between border-b bg-white px-8 py-4"><div><p className="font-semibold">{user?.firstName ?? user?.email}</p><p className="text-xs text-slate-500">{user?.roles.join(', ')}</p></div><div className="flex items-center gap-3"><details className="relative"><summary className="cursor-pointer rounded border px-3 py-1.5 text-sm">Notifications{unread ? ` (${unread})` : ''}</summary><div className="absolute right-0 z-10 mt-2 max-h-80 w-80 overflow-y-auto rounded border bg-white p-2 shadow-lg">{notifications.isLoading ? <p className="p-3 text-sm text-slate-500">Loading...</p> : notifications.isError ? <p className="p-3 text-sm text-rose-700">Unable to load notifications.</p> : notifications.data?.length ? notifications.data.map(item => <button className={`block w-full rounded p-3 text-left text-sm ${item.isRead ? 'bg-white' : 'bg-cyan-50'}`} key={item.id} onClick={() => { if (!item.isRead) void api.patch(`/notifications/${item.id}/read`).then(() => notifications.refetch()); }}><p className="font-medium">{item.title}</p><p className="mt-1 text-slate-600">{item.body}</p></button>) : <p className="p-3 text-sm text-slate-500">No notifications.</p>}</div></details><button onClick={() => void logout()} className="rounded border px-3 py-1.5 text-sm">Sign out</button></div></header><div className="p-8"><Outlet /></div></main></div>;
}
