import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';

type Preset = 'today' | 'last_7_days' | 'last_30_days' | 'this_month' | 'custom';
type Item = { label: string; count: number };
type Overview = {
  range: { from: string; to: string };
  kpis: { customers: number; leads: number; applications: number; sanctionedApplications: number; activeLeads: number; applicationsInProgress: number; rejectedApplications: number; pendingQueries: number };
  leadOverview: { byStatus: Item[]; bySource: Item[] };
  applicationOverview: { byStatus: Item[] };
};

const number = new Intl.NumberFormat('en-IN');
const labels: Record<Preset, string> = { today: 'Today', last_7_days: 'Last 7 Days', last_30_days: 'Last 30 Days', this_month: 'This Month', custom: 'Custom range' };

function Breakdown({ title, rows }: { title: string; rows: Item[] }) {
  const max = Math.max(1, ...rows.map(row => row.count));
  return <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-semibold text-slate-900">{title}</h2>{rows.length ? <ul className="mt-4 space-y-3">{rows.map(row => <li key={row.label}><div className="flex justify-between gap-3 text-sm"><span className="truncate text-slate-600">{row.label.replaceAll('_', ' ')}</span><b>{number.format(row.count)}</b></div><div className="mt-1 h-2 overflow-hidden rounded-full bg-slate-100"><i className="block h-full rounded-full bg-brand" style={{ width: `${row.count / max * 100}%` }} /></div></li>)}</ul> : <p className="mt-4 text-sm text-slate-500">No data for the selected period.</p>}</section>;
}

export function OperationalDashboard() {
  const { can } = useAuth();
  const [preset, setPreset] = useState<Preset>('last_30_days');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const enabled = preset !== 'custom' || Boolean(from && to);
  const params = useMemo(() => ({ preset, ...(preset === 'custom' ? { from, to } : {}) }), [preset, from, to]);
  const overview = useQuery<Overview>({ queryKey: ['dashboard-overview', params], queryFn: async () => (await api.get('/dashboard/overview', { params })).data.data, enabled, retry: false });
  const actions = [can('customers.create') && ['/customers/new', 'Add customer'], can('leads.create') && ['/leads/new', 'Create lead'], can('applications.create') && ['/applications/new', 'New application']].filter(Boolean) as [string, string][];
  if (overview.isLoading) return <p className="p-6 text-slate-600">Loading dashboard…</p>;
  if (overview.isError) return <section className="rounded-xl border border-rose-200 bg-rose-50 p-6"><h1 className="text-xl font-bold">Unable to load dashboard data.</h1><button className="mt-3 rounded bg-brand px-4 py-2 text-white" onClick={() => void overview.refetch()}>Retry</button></section>;
  const data = overview.data;
  if (!data) return null;
  const cards: [string, number, string][] = [['Total Customers', data.kpis.customers, 'Current CRM customer base'], ['Total Leads', data.kpis.leads, 'Created in reporting period'], ['Total Applications', data.kpis.applications, 'Created in reporting period'], ['Approved Applications', data.kpis.sanctionedApplications, 'Sanctioned applications'], ['Active Leads', data.kpis.activeLeads, 'Excludes lost and on-hold'], ['Applications in Progress', data.kpis.applicationsInProgress, 'Processing stages'], ['Rejected Applications', data.kpis.rejectedApplications, 'Historical records retained'], ['Pending Queries', data.kpis.pendingQueries, 'Open, assigned, or in progress']];
  return <main className="mx-auto max-w-screen-2xl space-y-6"><header className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start"><div><p className="text-sm font-semibold uppercase tracking-widest text-brand">Dashboard</p><h1 className="mt-2 text-3xl font-bold text-slate-950">Loan distribution overview</h1><p className="mt-2 text-slate-600">Operational performance across your CRM workspace.</p></div><div className="flex flex-wrap items-end gap-2 rounded-xl border bg-white p-3 shadow-sm"><label className="text-sm font-medium">Date range <select value={preset} onChange={event => setPreset(event.target.value as Preset)} className="ml-2 rounded border p-2">{Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>{preset === 'custom' && <><input aria-label="Dashboard start date" type="date" value={from} onChange={event => setFrom(event.target.value)} className="rounded border p-2" /><input aria-label="Dashboard end date" type="date" value={to} onChange={event => setTo(event.target.value)} className="rounded border p-2" /></>}<button className="rounded border px-3 py-2 text-sm font-semibold" onClick={() => void overview.refetch()}>Refresh</button></div></header>{!enabled ? <p className="rounded bg-slate-100 p-3 text-sm text-slate-600">Choose both dates to load a custom range.</p> : <><p className="text-sm text-slate-500">Reporting period: {data.range.from} to {data.range.to}</p>{actions.length > 0 && <section className="rounded-xl border bg-white p-5 shadow-sm"><h2 className="font-semibold">Quick Actions</h2><div className="mt-3 flex flex-wrap gap-3">{actions.map(([path, label]) => <Link key={path} to={path} className="rounded-lg bg-brand px-4 py-2 text-sm font-semibold text-white">+ {label}</Link>)}</div></section>}<section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{cards.map(([label, value, hint]) => <article key={label} className="rounded-xl border bg-white p-5 shadow-sm"><p className="text-sm font-medium text-slate-500">{label}</p><p className="mt-3 text-3xl font-bold text-slate-950">{number.format(value)}</p><p className="mt-2 text-xs text-slate-500">{hint}</p></article>)}</section><section className="grid gap-5 xl:grid-cols-3"><Breakdown title="Lead Status" rows={data.leadOverview.byStatus} /><Breakdown title="Lead Sources" rows={data.leadOverview.bySource} /><Breakdown title="Application Status" rows={data.applicationOverview.byStatus} /></section></>}</main>;
}
