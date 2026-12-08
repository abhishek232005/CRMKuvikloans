import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';

type CustomerCall = {
  attemptId: string; customerName: string; mobile: string; campaignName: string; employeeName: string;
  callDateTime: string; connectionStatus: string | null; outcome: string | null; callbackAt: string | null; remarks: string | null;
};

export function CallingCustomerCallDetails({ campaignId }: { campaignId: string }) {
  const { can } = useAuth();
  const report = useQuery({
    queryKey: ['calling-customer-call-details', campaignId],
    queryFn: async () => (await api.get('/calling/reports/team-dashboard', { params: { campaignId } })).data.data as { customerCalls: CustomerCall[] },
    enabled: Boolean(campaignId) && can('calling.reports.view'),
  });
  if (!can('calling.reports.view') || !campaignId) return null;

  return <article className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-6">
    <div><h3 className="font-semibold text-slate-900">Customer call details &amp; Previous Remarks</h3><p className="mt-1 text-xs text-slate-500">Each saved call remains a separate history row for the selected campaign.</p></div>
    {report.isError ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">Customer call details could not be loaded for this scope.</p> : report.isLoading ? <p role="status" className="py-4 text-sm text-slate-500">Loading customer call history…</p> : <div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[1100px] text-left text-sm"><thead className="bg-slate-50"><tr><th className="p-2">Customer</th><th className="p-2">Mobile</th><th className="p-2">Call date / time</th><th className="p-2">Employee</th><th className="p-2">Campaign</th><th className="p-2">Outcome</th><th className="p-2">Connection</th><th className="p-2">Previous Remarks</th></tr></thead><tbody>{report.data?.customerCalls.map(row => <tr className="border-t border-slate-100 align-top" key={row.attemptId}><td className="p-2 font-medium">{row.customerName}</td><td className="p-2 whitespace-nowrap">{row.mobile}</td><td className="p-2 whitespace-nowrap">{new Date(row.callDateTime).toLocaleString()}</td><td className="p-2">{row.employeeName}</td><td className="p-2">{row.campaignName}</td><td className="p-2">{row.outcome ?? '—'}</td><td className="p-2">{row.connectionStatus ?? '—'}</td><td className="min-w-56 whitespace-pre-wrap p-2">{row.remarks || '—'}</td></tr>)}</tbody></table>{!report.data?.customerCalls.length && <p className="p-4 text-center text-sm text-slate-500">No saved customer remarks for this campaign.</p>}</div>}
  </article>;
}

