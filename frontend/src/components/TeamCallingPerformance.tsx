import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { canViewTeamCallingPerformance } from './team-calling-ui';

type EmployeePerformance = {
  campaignId: string; campaignCode: string; campaignName: string; employeeId: string; employeeName: string;
  assignedCustomers: number; callsCompleted: number; connectedCalls: number; interestedCustomers: number;
  notInterestedCustomers: number; pendingCalls: number; callbackCount: number; completionPercent: number;
};
type CustomerCall = {
  attemptId: string; customerName: string; mobile: string; campaignName: string; campaignCode: string;
  employeeName: string; callDateTime: string; connectionStatus: string | null; outcome: string | null;
  callbackAt: string | null; remarks: string | null;
};
type Report = {
  campaigns: Array<{ id: string; code: string; name: string }>;
  summary: { totalImportedCustomers: number; totalAssignedCustomers: number; totalCallsRecorded: number; connectedCalls: number; interestedCustomers: number; notInterestedCustomers: number; pendingCalls: number; upcomingCallbacks: number };
  employees: EmployeePerformance[];
  customerCalls: CustomerCall[];
};
type ChartMetric = 'callsCompleted' | 'connectedCalls' | 'interestedCustomers' | 'completionPercent';

const number = new Intl.NumberFormat('en-IN');
const cardDefinitions = [
  { key: 'totalImportedCustomers', label: 'Imported customers', icon: '↓', tone: 'bg-sky-50 text-sky-800' },
  { key: 'totalAssignedCustomers', label: 'Assigned customers', icon: '◎', tone: 'bg-indigo-50 text-indigo-800' },
  { key: 'totalCallsRecorded', label: 'Calls recorded', icon: '◷', tone: 'bg-violet-50 text-violet-800' },
  { key: 'connectedCalls', label: 'Connected calls', icon: '↗', tone: 'bg-cyan-50 text-cyan-800' },
  { key: 'interestedCustomers', label: 'Interested', icon: '♡', tone: 'bg-emerald-50 text-emerald-800' },
  { key: 'notInterestedCustomers', label: 'Not interested', icon: '—', tone: 'bg-slate-100 text-slate-700' },
  { key: 'pendingCalls', label: 'Pending calls', icon: '◌', tone: 'bg-amber-50 text-amber-800' },
  { key: 'upcomingCallbacks', label: 'Upcoming callbacks', icon: '↻', tone: 'bg-teal-50 text-teal-800' },
] as const;
const chartLabels: Record<ChartMetric, string> = { callsCompleted: 'Calls completed', connectedCalls: 'Connected', interestedCustomers: 'Interested', completionPercent: 'Completion %' };
const dateValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const initialRange = () => {
  const to = new Date();
  const from = new Date(to);
  from.setDate(from.getDate() - 29);
  return { from: dateValue(from), to: dateValue(to) };
};

export function TeamCallingPerformance() {
  const { can, user } = useAuth();
  const roleCodes = user?.roles.map(role => role.trim().toLowerCase()) ?? [];
  const isSuperAdmin = roleCodes.includes('super_admin');
  const enabled = canViewTeamCallingPerformance(roleCodes, can('calling.reports.view'));
  const [range, setRange] = useState(initialRange);
  const [campaignId, setCampaignId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [chartMetric, setChartMetric] = useState<ChartMetric>('callsCompleted');
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const report = useQuery({
    queryKey: ['team-calling-performance', campaignId, employeeId, range.from, range.to],
    queryFn: async () => (await api.get('/calling/reports/team-dashboard', { params: { ...(campaignId ? { campaignId } : {}), ...(employeeId ? { employeeId } : {}), from: range.from, to: range.to } })).data.data as Report,
    enabled: enabled && Boolean(range.from && range.to && range.from <= range.to),
  });

  const employees = useMemo(() => {
    const grouped = new Map<string, { employeeId: string; employeeName: string; campaigns: Set<string>; assignedCustomers: number; callsCompleted: number; connectedCalls: number; interestedCustomers: number; notInterestedCustomers: number; pendingCalls: number; callbackCount: number }>();
    for (const row of report.data?.employees ?? []) {
      const item = grouped.get(row.employeeId) ?? { employeeId: row.employeeId, employeeName: row.employeeName, campaigns: new Set<string>(), assignedCustomers: 0, callsCompleted: 0, connectedCalls: 0, interestedCustomers: 0, notInterestedCustomers: 0, pendingCalls: 0, callbackCount: 0 };
      item.campaigns.add(row.campaignName);
      item.assignedCustomers += row.assignedCustomers;
      item.callsCompleted += row.callsCompleted;
      item.connectedCalls += row.connectedCalls;
      item.interestedCustomers += row.interestedCustomers;
      item.notInterestedCustomers += row.notInterestedCustomers;
      item.pendingCalls += row.pendingCalls;
      item.callbackCount += row.callbackCount;
      grouped.set(row.employeeId, item);
    }
    return [...grouped.values()].map(item => ({ ...item, campaignNames: [...item.campaigns].join(', '), completionPercent: item.assignedCustomers ? Math.round(((item.assignedCustomers - item.pendingCalls) / item.assignedCustomers) * 100) : 0 }))
      .sort((left, right) => right.completionPercent - left.completionPercent || right.callsCompleted - left.callsCompleted || left.employeeName.localeCompare(right.employeeName));
  }, [report.data?.employees]);
  const filteredEmployees = employees.filter(employee => !employeeId || employee.employeeId === employeeId);
  const visibleSummary = useMemo(() => {
    if (!employeeId) return report.data?.summary;
    return filteredEmployees.reduce((total, employee) => ({
      totalImportedCustomers: report.data?.summary.totalImportedCustomers ?? 0,
      totalAssignedCustomers: total.totalAssignedCustomers + employee.assignedCustomers,
      totalCallsRecorded: total.totalCallsRecorded + employee.callsCompleted,
      connectedCalls: total.connectedCalls + employee.connectedCalls,
      interestedCustomers: total.interestedCustomers + employee.interestedCustomers,
      notInterestedCustomers: total.notInterestedCustomers + employee.notInterestedCustomers,
      pendingCalls: total.pendingCalls + employee.pendingCalls,
      upcomingCallbacks: total.upcomingCallbacks + employee.callbackCount,
    }), { totalImportedCustomers: report.data?.summary.totalImportedCustomers ?? 0, totalAssignedCustomers: 0, totalCallsRecorded: 0, connectedCalls: 0, interestedCustomers: 0, notInterestedCustomers: 0, pendingCalls: 0, upcomingCallbacks: 0 });
  }, [employeeId, filteredEmployees, report.data?.summary]);
  const chartRows = [...filteredEmployees].sort((left, right) => right[chartMetric] - left[chartMetric]).slice(0, 8);
  const maxChartValue = Math.max(1, ...chartRows.map(row => row[chartMetric]));
  const leadingEmployee = employees[0];
  async function exportReport() {
    setExporting(true); setExportError('');
    try {
      const response = await api.get('/calling/reports/performance.xlsx', {
        params: { ...(campaignId ? { campaignId } : {}), ...(employeeId ? { employeeId } : {}), from: range.from, to: range.to },
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(response.data as Blob);
      const link = document.createElement('a'); link.href = url; link.download = 'calling-performance.xlsx'; link.click();
      window.URL.revokeObjectURL(url);
    } catch { setExportError('The filtered report could not be exported.'); }
    finally { setExporting(false); }
  }

  if (!enabled) return null;
  if (report.isError) return <section aria-labelledby="team-calling-performance" className="rounded-2xl border border-rose-200 bg-white p-5 shadow-sm"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.18em] text-rose-700">Calling analytics</p><h2 id="team-calling-performance" className="mt-1 text-xl font-bold text-slate-950">Team Calling Performance</h2><p className="mt-1 text-sm text-slate-600">Unable to load Calling data for your current scope.</p></div><button className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold" onClick={() => void report.refetch()}>Retry</button></div></section>;

  return <section aria-labelledby="team-calling-performance" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
    <div className="bg-gradient-to-r from-[#19266f] via-[#303db1] to-[#5271ef] px-5 py-4 text-white sm:px-7 sm:py-5">
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end"><div><p className="text-xs font-bold uppercase tracking-[.2em] text-emerald-200">● Calling Analytics · Read Only</p><h2 id="team-calling-performance" className="mt-1 text-xl font-extrabold sm:text-2xl">Team Calling Performance</h2><p className="mt-1 max-w-2xl text-sm text-blue-100">{isSuperAdmin || roleCodes.includes('master_admin') ? 'Organization-wide campaign and employee performance.' : 'Campaign progress and employee calling outcomes within your authorized teams.'}</p></div>
        <div className="grid gap-2 sm:grid-cols-3"><label className="text-xs font-semibold text-slate-200">Campaign<select aria-label="Calling performance campaign filter" className="mt-1 block min-h-10 w-full rounded-lg border border-white/20 bg-white px-3 text-sm font-medium text-slate-900" value={campaignId} onChange={event => setCampaignId(event.target.value)}><option value="">All authorized campaigns</option>{report.data?.campaigns.map(campaign => <option key={campaign.id} value={campaign.id}>{campaign.code} · {campaign.name}</option>)}</select></label><label className="text-xs font-semibold text-slate-200">From<input aria-label="Calling performance start date" type="date" value={range.from} onChange={event => setRange(current => ({ ...current, from: event.target.value }))} className="mt-1 block min-h-10 w-full rounded-lg border border-white/20 bg-white px-3 text-sm font-medium text-slate-900"/></label><label className="text-xs font-semibold text-slate-200">To<input aria-label="Calling performance end date" type="date" value={range.to} onChange={event => setRange(current => ({ ...current, to: event.target.value }))} className="mt-1 block min-h-10 w-full rounded-lg border border-white/20 bg-white px-3 text-sm font-medium text-slate-900"/></label></div>
        {can('calling.reports.export') && <button className="min-h-10 rounded-lg bg-white px-3 py-2 text-sm font-semibold text-slate-900 disabled:opacity-50" disabled={exporting || !range.from || !range.to || range.from > range.to} onClick={() => void exportReport()}>{exporting ? 'Exporting…' : 'Export Excel'}</button>}
      </div>
    </div>
    <div className="space-y-6 p-4 sm:p-6">
      {exportError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{exportError}</p>}{report.isLoading ? <p role="status" className="py-8 text-center text-sm text-slate-500">Loading scoped calling performance…</p> : !range.from || !range.to || range.from > range.to ? <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">Choose a valid date range to load calling activity.</p> : <>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{cardDefinitions.map(card => <article key={card.key} className="rounded-xl border border-slate-100 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md"><div className="flex items-center justify-between gap-2"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{card.label}</p><span aria-hidden="true" className={`grid h-9 w-9 place-items-center rounded-xl text-lg font-bold ${card.tone}`}>{card.icon}</span></div><p className="mt-3 text-2xl font-bold tracking-tight text-[#10263f]">{number.format(visibleSummary?.[card.key] ?? 0)}</p></article>)}</div>
        <div className="grid gap-5 xl:grid-cols-[1.15fr_1fr]">
          <article className="rounded-xl border border-slate-200 p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-slate-900">Employee leaderboard</h3><p className="mt-1 text-xs text-slate-500">Ranked by completion, then call volume</p></div><label className="text-xs font-medium text-slate-600">Employee<select aria-label="Calling performance employee filter" className="ml-2 min-h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm" value={employeeId} onChange={event => setEmployeeId(event.target.value)}><option value="">All employees</option>{employees.map(employee => <option key={employee.employeeId} value={employee.employeeId}>{employee.employeeName}</option>)}</select></label></div>
            <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead><tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500"><th className="p-2">Rank / Employee</th><th className="p-2">Campaigns</th><th className="p-2">Assigned</th><th className="p-2">Completed</th><th className="p-2">Connected</th><th className="p-2">Interested</th><th className="p-2">Pending</th><th className="p-2">Callbacks</th><th className="p-2">Progress</th></tr></thead><tbody>{filteredEmployees.map((employee, index) => <tr key={employee.employeeId} className="border-b border-slate-100 last:border-0"><td className="p-2"><span className="mr-2 inline-grid h-7 w-7 place-items-center rounded-full bg-[#10263f] text-xs font-bold text-white">{index + 1}</span><span className="font-semibold text-slate-800">{employee.employeeName}</span></td><td className="max-w-48 truncate p-2 text-xs text-slate-500" title={employee.campaignNames}>{employee.campaignNames || '—'}</td><td className="p-2">{number.format(employee.assignedCustomers)}</td><td className="p-2 font-semibold">{number.format(employee.callsCompleted)}</td><td className="p-2">{number.format(employee.connectedCalls)}</td><td className="p-2">{number.format(employee.interestedCustomers)}</td><td className="p-2">{number.format(employee.pendingCalls)}</td><td className="p-2">{number.format(employee.callbackCount)}</td><td className="min-w-32 p-2"><div className="flex items-center gap-2"><div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${employee.completionPercent}%` }}/></div><span className="w-9 text-right text-xs font-semibold">{employee.completionPercent}%</span></div></td></tr>)}</tbody></table>{!filteredEmployees.length && <p className="py-8 text-center text-sm text-slate-500">No employee activity matches these filters.</p>}</div>
          </article>
          <article className="rounded-xl border border-slate-200 p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold text-slate-900">Performance comparison</h3><p className="mt-1 text-xs text-slate-500">{leadingEmployee ? `Current leader: ${leadingEmployee.employeeName}` : 'Employee results in the selected scope'}</p></div><div role="group" aria-label="Chart metric" className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-1">{(Object.keys(chartLabels) as ChartMetric[]).map(metric => <button key={metric} aria-pressed={chartMetric === metric} onClick={() => setChartMetric(metric)} className={`rounded-md px-2 py-1.5 text-xs font-semibold ${chartMetric === metric ? 'bg-white text-emerald-800 shadow-sm' : 'text-slate-600'}`}>{chartLabels[metric]}</button>)}</div></div>
            <div className="mt-5 space-y-3">{chartRows.map((employee, index) => <button key={employee.employeeId} onClick={() => setEmployeeId(employee.employeeId)} className="group block w-full rounded-lg p-1 text-left hover:bg-slate-50"><div className="mb-1 flex justify-between gap-3 text-xs"><span className="truncate font-medium text-slate-700">{index + 1}. {employee.employeeName}</span><span className="font-semibold text-slate-900">{chartMetric === 'completionPercent' ? `${employee[chartMetric]}%` : number.format(employee[chartMetric])}</span></div><div className="h-2.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-gradient-to-r from-emerald-600 to-teal-400 transition-all duration-500 group-hover:brightness-95" style={{ width: `${employee[chartMetric] / maxChartValue * 100}%` }}/></div></button>)}{!chartRows.length && <p className="py-6 text-sm text-slate-500">No performance data for this selection.</p>}</div>
          </article>
        </div>
        <article className="rounded-xl border border-slate-200 p-4 sm:p-5">
          <div className="mb-3"><h3 className="font-semibold text-slate-900">Customer call details &amp; previous remarks</h3><p className="mt-1 text-xs text-slate-500">Each saved call is shown separately, including earlier calls for the same customer.</p></div>
          <div className="overflow-x-auto rounded-lg border border-slate-100"><table className="w-full min-w-[1250px] text-left text-sm"><thead className="bg-slate-50"><tr className="text-xs uppercase tracking-wide text-slate-500"><th className="p-3">Customer</th><th className="p-3">Mobile</th><th className="p-3">Campaign</th><th className="p-3">Call date / time</th><th className="p-3">Employee</th><th className="p-3">Connection</th><th className="p-3">Outcome</th><th className="p-3">Callback</th><th className="p-3">Previous remarks</th></tr></thead><tbody>{(report.data?.customerCalls ?? []).map(row => <tr className="border-t border-slate-100 align-top" key={row.attemptId}><td className="p-3 font-medium text-slate-800">{row.customerName}</td><td className="p-3 whitespace-nowrap">{row.mobile}</td><td className="p-3">{row.campaignName} <span className="text-xs text-slate-500">({row.campaignCode})</span></td><td className="p-3 whitespace-nowrap">{new Date(row.callDateTime).toLocaleString()}</td><td className="p-3">{row.employeeName}</td><td className="p-3">{row.connectionStatus ?? '—'}</td><td className="p-3">{row.outcome ?? '—'}</td><td className="p-3 whitespace-nowrap">{row.callbackAt ? new Date(row.callbackAt).toLocaleString() : '—'}</td><td className="p-3 min-w-64 whitespace-pre-wrap">{row.remarks || '—'}</td></tr>)}</tbody></table>{!report.isLoading && !report.data?.customerCalls?.length && <p className="p-5 text-center text-sm text-slate-500">No saved call remarks match these filters.</p>}</div>
        </article>
        <p className="text-xs text-slate-500">Customer assignment totals show the current authorized campaign scope. Call outcomes and callbacks are filtered by the selected call date range.</p>
      </>}
    </div>
  </section>;
}
