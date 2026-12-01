import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { TeamCallingPerformance } from './TeamCallingPerformance';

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
  return <main className="mx-auto w-full max-w-[1720px] space-y-4 sm:space-y-5">
    <section className="relative isolate overflow-hidden rounded-2xl border border-blue-100 bg-gradient-to-r from-white via-[#f5f7ff] to-[#e7edff] px-5 py-5 shadow-sm sm:px-7 sm:py-6">
      <div className="relative z-[1] flex flex-col justify-between gap-5 xl:flex-row xl:items-start"><div className="max-w-2xl"><span className="inline-flex rounded-full bg-blue-100 px-3 py-1 text-xs font-bold text-blue-800">Dashboard</span><h1 className="mt-2 text-2xl font-extrabold tracking-tight text-[#111b3d] sm:text-3xl">Loan Distribution Overview</h1><p className="mt-1 text-sm text-slate-600 sm:text-base">Track your CRM performance and loan distribution at a glance.</p><p className="mt-4 flex flex-wrap items-center gap-2 text-xs font-medium text-slate-600 sm:text-sm"><span aria-hidden="true" className="text-blue-700">▦</span>Reporting Period: <span>{data.range.from} to {data.range.to}</span></p></div>
        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-white/90 bg-white/90 p-2.5 shadow-sm backdrop-blur"><label className="text-xs font-semibold text-slate-600">Date range<select aria-label="Dashboard date range" value={preset} onChange={event => setPreset(event.target.value as Preset)} className="mt-1 block min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800">{Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>{preset === 'custom' && <><label className="text-xs font-semibold text-slate-600">From<input aria-label="Dashboard start date" type="date" value={from} onChange={event => setFrom(event.target.value)} className="mt-1 block min-h-10 rounded-lg border border-slate-200 px-2 text-sm" /></label><label className="text-xs font-semibold text-slate-600">To<input aria-label="Dashboard end date" type="date" value={to} onChange={event => setTo(event.target.value)} className="mt-1 block min-h-10 rounded-lg border border-slate-200 px-2 text-sm" /></label></>}<button className="min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50" onClick={() => void overview.refetch()}>↻ <span className="hidden sm:inline">Refresh</span></button></div>
      </div>
      <svg aria-hidden="true" viewBox="0 0 390 180" className="pointer-events-none absolute -bottom-4 right-2 hidden h-44 w-[25rem] opacity-75 md:block xl:right-8"><defs><linearGradient id="hero-blue" x1="0" x2="1"><stop stopColor="#94b8ff"/><stop offset="1" stopColor="#2463eb"/></linearGradient></defs><path d="M5 155h375" stroke="#cbd8fb" strokeWidth="3"/><path d="M255 128h100v27H255z" fill="#c7d7ff"/><path d="M292 95h37v60h-37zM338 72h38v83h-38z" fill="#a9c4ff"/><ellipse cx="100" cy="139" rx="41" ry="11" fill="#f6b431"/><path d="M59 127c0-6 18-11 41-11s41 5 41 11v12c0 6-18 11-41 11s-41-5-41-11z" fill="#f7c850" stroke="#eeaa23" strokeWidth="2"/><ellipse cx="100" cy="127" rx="41" ry="11" fill="#ffe08a" stroke="#eeaa23" strokeWidth="2"/><path d="M168 47h91l-10 96h-91z" fill="white" stroke="#8eafff" strokeWidth="5"/><path d="M183 72h52M180 87h48M178 108l7 7 11-13M202 115l7 7 11-13" fill="none" stroke="url(#hero-blue)" strokeWidth="6" strokeLinecap="round"/><path d="M252 92l62-45m-21 2 22-5-1 22" fill="none" stroke="#2563eb" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round"/><path d="M24 155c20-42 46-39 62-45m-37 0c-13-21-25-24-39-25m39 25c4-22 12-30 24-39" fill="none" stroke="#9ed8c2" strokeWidth="5" strokeLinecap="round"/></svg>
    </section>
    {!enabled ? <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Choose both dates to load a custom range.</p> : <>
      {actions.length > 0 && <section className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm sm:px-6"><div className="flex flex-wrap items-center gap-3"><h2 className="mr-1 font-bold text-[#111b3d]">Quick Actions:</h2>{actions.map(([path, label]) => <Link key={path} to={path} className="rounded-xl bg-gradient-to-r from-blue-700 to-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md">＋ {label}</Link>)}</div></section>}
      <TeamCallingPerformance/>
      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{cards.map(([label, value, hint], index) => <article key={label} className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md sm:p-5"><div className="flex items-start justify-between gap-2"><p className="text-sm font-medium text-slate-600">{label}</p><span aria-hidden="true" className={`grid h-9 w-9 place-items-center rounded-xl text-base ${['bg-violet-100 text-violet-700','bg-emerald-100 text-emerald-700','bg-orange-100 text-orange-700','bg-teal-100 text-teal-700'][index % 4]}`}>{['●','▰','➤','✓','♟','⌛','×','▣'][index]}</span></div><p className="mt-2 text-2xl font-extrabold tracking-tight text-[#111b3d] sm:text-3xl">{number.format(value)}</p><p className="mt-1 text-xs text-slate-500">{hint}</p></article>)}</section>
      <section className="grid gap-4 xl:grid-cols-3"><Breakdown title="Lead Status" rows={data.leadOverview.byStatus} /><Breakdown title="Lead Sources" rows={data.leadOverview.bySource} /><Breakdown title="Application Status" rows={data.applicationOverview.byStatus} /></section>
    </>}</main>;
}
