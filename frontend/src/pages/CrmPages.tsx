import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom';
import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { currentStatusFilterValue, currentStatusFromFilter, currentStatusOptions, customerStatusQueryParams, FULLY_DISBURSEMENT_FILTER, leadStatusQueryParams } from './customer-status-filter';
import { isRevokedLeadAccessError, revokedLeadAccessMessage } from './lead-access-error';
import { canRevokeLeadShare } from './lead-sharing-permissions';
import { canExportCrmRecords } from './crm-export-access';
import {
  customerFormValues,
  customerPayload,
  followUpStatuses,
  loanTypes,
  employmentTypes,
  type CustomerFormValues,
  validateCustomerForm,
} from './customer-form';

type Person = { id: string; firstName: string; lastName?: string; email?: string };
type OwnershipPerson = { id: string; name: string; roles: string[] };
type Ownership = { createdBy: OwnershipPerson | null; assignedTo: OwnershipPerson | null; assignedAt?: string | null; lifecycleStatus: string; createdAt: string };
type Customer = { id: string; businessId: string; fullName: string; mobile: string; alternateMobile?: string; email?: string; lifecycleStatus: string; followUpType?: string; currentStatus?: string; dob?: string; gender?: string; employmentType?: string; leadSourceType?: string; employeeName?: string; channelName?: string; onlineSourceName?: string; professionalType?: string; registrationNumber?: string; organizationName?: string; designation?: string; workLocation?: string; businessAddress?: string; businessVintageMonths?: number; netReceipt?: string; existingEmi?: string; gstDetails?: string; msmeDetails?: string; addressLine?: string; city?: string; state?: string; pincode?: string; monthlyIncome?: string; requestedLoanAmount?: string; sourceId?: string; campaignId?: string; preferredProductId?: string; preferredLoanType?: string; loanPurpose?: string; intakeLeadId?: string; intakeLead?: { id: string; snapshot?: { notes?: string } }; enquiries?: Array<{ id: string; businessId: string; productKey?: string; product?: { id: string; name: string } | null; status?: string; createdAt: string; currentStatus?: string | null; createdBy?: Person | null; assignedTo?: Person | null }>; latestEnquiry?: { id: string; businessId: string; productKey?: string; product?: { id: string; name: string } | null; status?: string; createdAt: string; currentStatus?: string | null; assignedTo?: Person | null } | null; tags?: string[]; pan?: string | null; aadhaar?: string | null; aadhaarStatus?: string; assignedRm?: Person; branch?: { name: string }; source?: { name: string }; campaign?: { name: string }; preferredProduct?: { name: string }; ownership?: Pick<Ownership, 'createdBy' | 'assignedTo'> };
type Ref = { id: string; businessId?: string; fullName?: string; mobile?: string; name?: string; firstName?: string; lastName?: string };
type LeadShare = { id: string; leadId: string; sharedBy: Person; sharedTo: Person; createdAt: string; revokedAt?: string | null };
type Lead = { id: string; businessId: string; status: string; currentStatus?: string | null; requiredAmount?: string; createdAt: string; updatedAt: string; snapshot?: { notes?: string; productData?: Record<string, string | number | boolean | string[]>; sourceDetails?: { branchName?: string; dsaName?: string; employeeId?: string; employeeName?: string }; enquiry?: { followUpType?: string; currentStatus?: string; productKey?: string; leadSourceType?: string; employeeName?: string; channelName?: string; onlineSourceName?: string; [key: string]: unknown } }; customer?: Customer; source?: { name: string }; campaign?: { name: string }; product?: { name: string }; assignedTo?: Person; createdBy?: Person; customerId?: string; sourceId?: string; campaignId?: string; productId?: string; assignedToId?: string; shares?: LeadShare[]; auditHistory?: Audit[] };
type ProductField = { id: string; fieldKey: string; label: string; fieldType: string; isRequired: boolean; options?: unknown[] };
type Audit = { id: string; action: string; createdAt: string; newValue?: Record<string, unknown> };
type CustomerDetail = { customer: Customer; loanSummary: Record<string, number>; loans: Loan[]; leads: Lead[]; documents: CustomerDocument[]; tasks: Task[]; followUps: FollowUp[]; activities: Activity[]; notes: Note[] };
type Loan = { id: string; businessId: string; status: string; requestedAmount: string; approvedAmount?: string; createdAt: string; product?: { name: string }; lender?: { name: string } };
type CustomerDocument = { id: string; documentType: string; verificationStatus: string; createdAt: string; rejectionReason?: string; document?: { businessId: string; originalFileName: string; mimeType: string; sizeBytes: number; status: string; versionNumber: number; createdAt: string } };
type Task = { id: string; businessId: string; title: string; description?: string; priority: string; status: string; dueDate?: string; createdAt: string; assignedTo?: Person };
type FollowUp = { id: string; businessId: string; scheduledAt: string; channel: string; notes?: string; completedAt?: string; createdAt: string };
type Activity = { id: string; type: string; description: string; createdAt: string; isSystem: boolean; createdBy?: Person };
type Note = { id: string; note: string; createdAt: string; createdBy?: Person };
type CustomerAudit = { id: string; action: string; createdAt: string; performedBy: OwnershipPerson | null; oldValue?: Record<string, unknown>; newValue?: Record<string, unknown> };

const customerStatuses = ['ASSIGNED', 'MEETING_PENDING_DISCUSSION', 'DOCUMENTS_FOLLOW_UP', 'LOGIN', 'SANCTIONED', FULLY_DISBURSEMENT_FILTER, 'WITH_CREDIT', 'REJECTED', 'ACTIVE', 'INACTIVE', 'NEW', 'LOAN_PROCESSING', 'LOAN_APPROVED', 'LOAN_DISBURSED', 'LOAN_COMPLETED', ...currentStatusOptions.filter(status => status !== 'Fully Disbursement').map(currentStatusFilterValue)];
const leadStatuses = ['new', 'assigned', 'contacted', 'interested', 'profiled', 'eligibility_checked', 'documents_pending', 'documents_received', 'ready_for_login', 'login_initiated', 'lost', 'on_hold'];
const label = (value?: string) => value ? value.replaceAll('_', ' ').replace(/\b\w/g, character => character.toUpperCase()) : '—';
const money = (value?: string | number) => value === undefined || value === null ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(Number(value));
const dateTime = (value?: string) => value ? new Date(value).toLocaleString('en-IN') : '—';
const errorMessage = (error: unknown, fallback = 'Unable to complete this request.') => (error as { response?: { data?: { message?: string } } }).response?.data?.message ?? fallback;
const Loading = ({ text = 'Loading...' }: { text?: string }) => <p className="rounded-lg border border-slate-200 bg-white p-6 text-center text-slate-500">{text}</p>;
const ApiError = () => <p className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-rose-700">Unable to load data. Please try again.</p>;
const RevokedLeadAccess = () => <section role="alert" className="space-y-4 rounded-lg border border-rose-200 bg-rose-50 p-5 text-rose-800"><p>{revokedLeadAccessMessage}</p><Link to="/leads" className="inline-flex rounded bg-brand px-4 py-2 font-medium text-white">Back to Leads</Link></section>;
function CrmExportButton({ kind }: { kind: 'customers' | 'leads' }) {
  const { user } = useAuth();
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  if (!canExportCrmRecords(user?.roles)) return null;
  const download = async () => {
    setDownloading(true); setError('');
    try {
      const response = await api.get(`/${kind}/export`, { responseType: 'blob' });
      const url = URL.createObjectURL(response.data);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = kind === 'customers' ? 'Customers_Export.xlsx' : 'Leads_Export.xlsx';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch { setError('Excel export failed. Please retry.'); }
    finally { setDownloading(false); }
  };
  return <span className="inline-flex flex-col items-end gap-1"><button type="button" onClick={() => void download()} disabled={downloading} className="rounded-lg border border-emerald-700 px-4 py-2.5 font-semibold text-emerald-800 disabled:opacity-60">{downloading ? 'Preparing Excel…' : 'Download Excel'}</button>{error && <span role="alert" className="text-xs text-rose-700">{error}</span>}</span>;
}
const Empty = () => <p className="p-6 text-center text-slate-500">No records found.</p>;
function useLeadRefs(enabled = true, leadId?: string) { return useQuery({ queryKey: ['lead-reference', leadId], queryFn: async () => (await api.get('/reference-data', { params: { leadId } })).data.data, enabled }); }
function ShareLeadDialog({ lead, onClose, onShared }: { lead: Lead; onClose: () => void; onShared: () => Promise<unknown> | void }) {
  const employees = useQuery({ queryKey: ['shareable-employees', lead.id], queryFn: async () => (await api.get(`/leads/${lead.id}/shareable-employees`)).data.data as Person[] });
  const shareState = useQuery({ queryKey: ['lead-share-state', lead.id], queryFn: async () => (await api.get(`/leads/${lead.id}/shares`)).data.data as LeadShare[] });
  const [search, setSearch] = useState(''); const [selectedId, setSelectedId] = useState(''); const [message, setMessage] = useState(''); const [saving, setSaving] = useState(false);
  const visible = (employees.data ?? []).filter(person => `${person.firstName} ${person.lastName ?? ''} ${person.email ?? ''}`.toLowerCase().includes(search.toLowerCase()));
  const activeShares = shareState.data?.filter(share => !share.revokedAt) ?? [];
  const sharedIds = new Set(activeShares.map(share => share.sharedTo.id));
  const share = async () => { if (!selectedId) { setMessage('Select an active employee.'); return; } setSaving(true); setMessage(''); try { await api.post(`/leads/${lead.id}/shares`, { sharedToId: selectedId }); await Promise.all([onShared(), shareState.refetch()]); onClose(); } catch (error) { setMessage(errorMessage(error)); } finally { setSaving(false); } };
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-3 sm:items-center" role="dialog" aria-modal="true" aria-label="Share lead"><section className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl"><div className="flex items-start justify-between gap-3"><div><h2 className="text-lg font-bold">Share Lead</h2><p className="text-sm text-slate-500">{lead.businessId} · only active employees are available.</p></div><button aria-label="Close share dialog" onClick={onClose} className="rounded p-1 text-slate-500">×</button></div>{activeShares.length > 0 && <div className="mt-3 rounded-lg bg-slate-50 p-3 text-sm"><p className="mb-1 font-semibold">Currently shared with</p>{activeShares.map(share => <p key={share.id}>{share.sharedTo.firstName} {share.sharedTo.lastName ?? ''} · Active</p>)}</div>}<input autoFocus value={search} onChange={event => setSearch(event.target.value)} placeholder="Search employee by name or email" className="mt-4 w-full rounded-lg border p-3"/><div className="mt-3 max-h-56 overflow-y-auto rounded-lg border">{employees.isLoading || shareState.isLoading ? <Loading text="Loading active employees..." /> : visible.length ? visible.map(person => { const alreadyShared = sharedIds.has(person.id); return <label className={`flex items-center gap-3 border-b p-3 last:border-0 ${alreadyShared ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`} key={person.id}><input type="radio" name="shareEmployee" value={person.id} disabled={alreadyShared} checked={selectedId === person.id} onChange={() => setSelectedId(person.id)} /><span><span className="block font-medium">{person.firstName} {person.lastName ?? ''}</span><span className="text-xs text-slate-500">{person.email} · {alreadyShared ? 'Already shared' : 'Available'}</span></span></label>; }) : <Empty />}</div>{message && <p className="mt-3 text-sm text-rose-700">{message}</p>}<footer className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><button onClick={onClose} className="rounded-lg border px-4 py-2">Cancel</button><button disabled={saving || employees.isLoading || shareState.isLoading || !selectedId} onClick={() => void share()} className="rounded-lg bg-brand px-4 py-2 font-medium text-white disabled:opacity-60">{saving ? 'Sharing...' : 'Share Lead'}</button></footer></section></div>;
}

function LeadSharesPanel({ lead, canManage, onChanged }: { lead: Lead; canManage: boolean; onChanged: () => Promise<unknown> | void }) {
  const [message, setMessage] = useState(''); const [revokingId, setRevokingId] = useState('');
  if (!lead.shares?.length) return null;
  const revoke = async (share: LeadShare) => { setRevokingId(share.id); setMessage(''); try { await api.delete(`/leads/${lead.id}/shares/${share.id}`); await onChanged(); } catch (error) { setMessage(errorMessage(error)); } finally { setRevokingId(''); } };
  return <section className="rounded-lg border bg-white p-5"><h2 className="text-lg font-semibold">Lead sharing</h2><div className="mt-3 space-y-2">{lead.shares.map(share => { const active = !share.revokedAt; return <div className="flex flex-wrap items-center justify-between gap-2 rounded border p-3 text-sm" key={share.id}><span><span className="font-medium">{share.sharedTo.firstName} {share.sharedTo.lastName ?? ''}</span><span className="ml-2 text-slate-500">Shared by {share.sharedBy.firstName} {share.sharedBy.lastName ?? ''} · {active ? 'Active' : 'Revoked'}</span><span className="ml-2 text-slate-500">{dateTime(active ? share.createdAt : share.revokedAt ?? share.createdAt)}</span></span>{active && canManage && <button disabled={revokingId === share.id} onClick={() => void revoke(share)} className="text-rose-700 disabled:opacity-50">{revokingId === share.id ? 'Revoking…' : 'Revoke access'}</button>}</div>; })}</div>{message && <p role="status" className="mt-3 text-sm text-rose-700">{message}</p>}</section>;
}
function useCustomerRefs(enabled = true) { return useQuery({ queryKey: ['customer-reference'], queryFn: async () => (await api.get('/customer-reference-data')).data.data as { users: Array<Person & { branchId?: string }>; branches: Array<{ id: string; name: string }>; roles: Array<{ id: string; name: string }>; sources: Ref[]; products: Ref[]; campaigns: Ref[] }, enabled }); }
function useCustomerCountFallback(key: string, enabled: boolean, lifecycleStatus?: string) {
  return useQuery({
    queryKey: ['customer-count-fallback', key],
    queryFn: async () => Number((await api.get('/customers', { params: { page: 1, limit: 1, lifecycleStatus } })).data.pagination?.total ?? 0),
    enabled,
  });
}

export function CustomersPage() {
  const { can } = useAuth();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [employeeUserId, setEmployeeUserId] = useState('');
  const [page, setPage] = useState(1);
  const refs = useCustomerRefs(can('customers.view_all'));
  const query = useQuery({ queryKey: ['customers', search, status, employeeUserId, page], queryFn: async () => (await api.get('/customers', { params: { search, ...customerStatusQueryParams(status), employeeUserId: employeeUserId || undefined, page, limit: 10 } })).data, enabled: can('customers.view') });
  const stats = useQuery({ queryKey: ['customer-stats'], queryFn: async () => (await api.get('/customers/stats')).data.data, enabled: can('customers.view') });
  // Keep the summary cards populated from the same scoped CRM list API when
  // the aggregate stats endpoint is temporarily unavailable. The list API
  // applies the same CRM-only customer filter and returns an exact total.
  const totalFallback = useCustomerCountFallback('total', stats.isError && can('customers.view'));
  const activeFallback = useCustomerCountFallback('active', stats.isError && can('customers.view'), 'ACTIVE');
  const newFallback = useCustomerCountFallback('new', stats.isError && can('customers.view'), 'NEW');
  const customerCounts = {
    total: stats.data?.total ?? totalFallback.data ?? query.data?.pagination?.total,
    active: stats.data?.active ?? activeFallback.data,
    new: stats.data?.new ?? newFallback.data,
  };
  const rows: Customer[] = query.data?.data ?? [];
  const pagination = query.data?.pagination;
  if (!can('customers.view')) return <ApiError />;
  const deactivate = async (id: string) => { if (window.confirm('Are you sure you want to deactivate this customer?')) { try { await api.delete(`/customers/${id}`); await Promise.all([query.refetch(), stats.refetch()]); } catch { window.alert('Unable to deactivate customer. Please try again.'); } } };
  return <div className="mx-auto max-w-7xl space-y-5"><header className="flex flex-wrap items-center justify-between gap-4"><div><h1 className="text-3xl font-bold">Customers</h1><p className="mt-1 text-sm text-slate-500">Customer profiles can hold multiple product enquiries. The newest enquiry appears here and in Leads.</p></div><div className="flex flex-wrap items-center gap-2"><CrmExportButton kind="customers" />{can('customers.create') && <Link to="/customers/new" className="rounded-lg bg-brand px-5 py-2.5 font-semibold text-white">＋ Add Customer</Link>}</div></header><section className="grid gap-4 md:grid-cols-3">{[['Total Customers', customerCounts.total], ['Active Customers', customerCounts.active], ['New Customers', customerCounts.new]].map(([name, value]) => <div className="rounded-xl border bg-white p-5 shadow-sm" key={String(name)}><p className="text-sm text-slate-500">{name}</p><p className="mt-1 text-2xl font-bold">{value ?? '—'}</p></div>)}</section>{stats.isError && <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"><span>Customer summary is reconnecting to the live customer list.</span><button className="rounded border border-amber-300 px-3 py-1.5 font-medium" onClick={() => void stats.refetch()}>Retry summary</button></div>}<section className="grid grid-cols-1 gap-3 rounded-xl border bg-white p-3 sm:grid-cols-2 xl:grid-cols-4"><input className="min-w-0 rounded-lg border p-2" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="Search by name, ID or mobile..."/><select className="min-w-0 rounded-lg border p-2" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}><option value="">All statuses</option>{customerStatuses.map(item => { const current = currentStatusFromFilter(item); return <option key={item} value={item}>{item === FULLY_DISBURSEMENT_FILTER ? 'Disbursement' : current ?? label(item)}</option>; })}</select>{can('customers.view_all') && <select aria-label="Filter customers by employee" className="min-w-0 rounded-lg border p-2" value={employeeUserId} onChange={event => { setEmployeeUserId(event.target.value); setPage(1); }}><option value="">All Employees</option>{(() => { const priority = ['vivek k pandey sir', 'kunal sir', 'pankaj kumawat', 'radha koli', 'disha sanwariya', 'sahil sain', 'jyoti mishra', 'fardeen khan', 'anil kumar', 'tamanna ojwani', 'divya nawal']; const users = refs.data?.users ?? []; return [...users].sort((a, b) => { const getName = (user: typeof a) => `${user.firstName} ${user.lastName ?? ''}`.trim().toLowerCase(); const rank = (user: typeof a) => priority.findIndex(item => getName(user).includes(item)); const ar = rank(a), br = rank(b); return (ar < 0 ? priority.length : ar) - (br < 0 ? priority.length : br); }); })().map(user => <option key={user.id} value={user.id}>{user.firstName} {user.lastName ?? ''}</option>)}</select>}<button onClick={() => query.refetch()} className="rounded-lg border px-4">↻ Refresh</button></section>{query.isError ? <ApiError /> : <section className="overflow-hidden rounded-xl border bg-white"><div className="overflow-x-auto"><table className="min-w-full text-left text-sm"><thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>{['ID', 'Name', 'Mobile', 'Product Enquiries', 'Created By', 'Assigned To', 'Current Status', 'Actions'].map(item => <th className="px-5 py-4" key={item}>{item}</th>)}</tr></thead><tbody className="divide-y">{query.isLoading ? <tr><td colSpan={8}><Loading text="Loading..." /></td></tr> : rows.length === 0 ? <tr><td colSpan={8}><Empty /></td></tr> : rows.map(customer => <tr key={customer.id}><td className="px-5 py-4 text-xs">{customer.businessId}</td><td className="px-5 py-4 font-semibold">{customer.fullName}</td><td className="px-5 py-4">{customer.mobile}</td><td className="px-5 py-4">{customer.enquiries?.length ? <div className="min-w-56 space-y-2">{customer.enquiries.map(enquiry => <div className="border-b border-slate-100 pb-2 last:border-0 last:pb-0" key={enquiry.id}><Link className="font-medium text-brand" to={`/leads/${enquiry.id}`}>{enquiry.product?.name ?? enquiry.productKey ?? 'Enquiry'} · {enquiry.businessId}</Link><p className="mt-1 text-xs text-slate-500">{dateTime(enquiry.createdAt)} · {enquiry.currentStatus ?? label(enquiry.status)} · By {enquiry.createdBy ? `${enquiry.createdBy.firstName} ${enquiry.createdBy.lastName ?? ''}`.trim() : 'Unknown'} · {enquiry.assignedTo ? `${enquiry.assignedTo.firstName} ${enquiry.assignedTo.lastName ?? ''}`.trim() : 'Unassigned'}</p></div>)}</div> : customer.latestEnquiry ? <Link className="font-medium text-brand" to={`/leads/${customer.latestEnquiry.id}`}>{customer.latestEnquiry.product?.name ?? customer.latestEnquiry.productKey ?? 'Enquiry'}</Link> : '—'}</td><td className="px-5 py-4">{customer.ownership?.createdBy?.name ?? 'Unknown'}</td><td className="px-5 py-4">{customer.ownership?.assignedTo?.name ?? 'Unassigned'}</td><td className="px-5 py-4"><span className="rounded-full bg-cyan-50 px-2 py-1 text-xs text-cyan-700">{customer.latestEnquiry ? (customer.latestEnquiry.currentStatus ?? label(customer.latestEnquiry.status)) : customer.currentStatus || '—'}</span></td><td className="space-x-2 px-5 py-4">{can('customers.view') && <Link className="text-brand" to={`/customers/${customer.id}`}>View</Link>}{can('customers.update') && <Link className="text-brand" to={`/customers/${customer.id}/edit`}>Edit</Link>}{can('customers.delete') && customer.lifecycleStatus !== 'INACTIVE' && <button className="text-rose-700" onClick={() => deactivate(customer.id)}>Deactivate</button>}</td></tr>)}</tbody></table></div><footer className="flex justify-between border-t px-5 py-4 text-sm"><span>Showing {rows.length ? (page - 1) * 10 + 1 : 0}–{(page - 1) * 10 + rows.length} of {pagination?.total ?? 0} customers</span><span className="space-x-2"><button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><button disabled={!pagination || page >= pagination.totalPages} onClick={() => setPage(page + 1)}>Next</button></span></footer></section>}</div>;
}

export function NewCustomerPage() { return <CustomerForm />; }
export function EditCustomerPage() { return <CustomerForm edit />; }

function CustomerForm({ edit = false }: { edit?: boolean }) {
  const { id } = useParams();
  const nav = useNavigate();
  const queryClient = useQueryClient();
  const { can, user } = useAuth();
  const draftKey = `customer-intake-draft:${user?.id ?? 'signed-out'}`;
  const detail = useQuery({
    queryKey: ['customer-edit', id],
    queryFn: async () => (await api.get(`/customers/${id}`)).data.data as CustomerDetail,
    enabled: edit && !!id && can('customers.view'),
  });
  const customer = detail.data?.customer;
  const refs = useCustomerRefs((edit ? can('customers.update') : can('customers.create')));
  const [values, setValues] = useState<CustomerFormValues>(() => {
    if (!edit && user?.id) {
      try {
        const saved = sessionStorage.getItem(draftKey);
        if (saved) return customerFormValues(JSON.parse(saved));
      } catch { /* Ignore unavailable or malformed session drafts. */ }
    }
    return customerFormValues();
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const identityMobile = values.mobile.replace(/\D/g, '');
  const identityEmail = values.email.trim();
  const identityLookup = useQuery({
    queryKey: ['customer-identity', user?.id, identityMobile, identityEmail],
    queryFn: async () => (await api.get('/customers/find-identity', { params: { mobile: /^\d{10}$/.test(identityMobile) ? identityMobile : undefined, email: identityEmail || undefined } })).data.data as { customer: Pick<Customer, 'id' | 'businessId' | 'fullName' | 'mobile' | 'email'> | null },
    enabled: !edit && can('customers.create') && (/^\d{10}$/.test(identityMobile) || /^\S+@\S+\.\S+$/.test(identityEmail)),
    staleTime: 30_000,
    retry: false,
  });

  useEffect(() => {
    if (edit && customer) setValues(customerFormValues(customer));
  }, [customer, edit]);
  useEffect(() => {
    if (!edit && user?.id) {
      try { sessionStorage.setItem(draftKey, JSON.stringify(values)); } catch { /* Keep the form usable if browser storage is unavailable. */ }
    }
  }, [draftKey, edit, user?.id, values]);
  if ((edit && !can('customers.update')) || (!edit && !can('customers.create'))) return <Navigate to="/customers" replace />;
  if (edit && detail.isLoading) return <Loading />;
  if (edit && detail.isError) return <ApiError />;

  const update = (name: keyof CustomerFormValues, value: string) => {
    setValues(current => ({ ...current, [name]: value, ...(name === 'followUpType' ? { currentStatus: '' } : {}), ...(name === 'leadSourceType' ? { employeeName: '', employeeNameOther: '', channelName: '', branchName: '', dsaName: '', onlineSourceName: '', onlineSourceOther: '' } : {}) }));
    setFieldErrors(current => ({ ...current, [name]: '' }));
  };
  const inputClass = 'mt-1 w-full rounded border border-slate-300 p-3 focus:border-brand focus:outline-none';
  const FieldLabel = ({ label, required }: { label: string; required?: boolean }) => <span className="text-sm font-medium text-slate-700">{label}{required && <span className="ml-1 text-rose-600" aria-hidden="true">*</span>}</span>;
  const Input = ({ name, label: fieldLabel, type = 'text', min, required = false, autoComplete }: { name: keyof CustomerFormValues; label: string; type?: string; min?: number; required?: boolean; autoComplete?: string }) => <label><FieldLabel label={fieldLabel} required={required}/><input name={name} type={type} min={min} autoComplete={autoComplete} value={values[name]} onChange={event => update(name, event.target.value)} className={inputClass} aria-invalid={Boolean(fieldErrors[name])}/>{fieldErrors[name] && <span className="mt-1 block text-sm text-rose-700">{fieldErrors[name]}</span>}</label>;
  const Textarea = ({ name, label: fieldLabel }: { name: 'addressLine' | 'businessAddress' | 'remark'; label: string }) => <label className="md:col-span-2"><FieldLabel label={fieldLabel}/><textarea name={name} value={values[name]} onChange={event => update(name, event.target.value)} className={inputClass} rows={3}/></label>;
  const Select = ({ name, label: fieldLabel, required = false, children }: { name: keyof CustomerFormValues; label: string; required?: boolean; children: React.ReactNode }) => <label><FieldLabel label={fieldLabel} required={required}/><select name={name} value={values[name]} onChange={event => update(name, event.target.value)} className={inputClass} aria-invalid={Boolean(fieldErrors[name])}>{children}</select>{fieldErrors[name] && <span className="mt-1 block text-sm text-rose-700">{fieldErrors[name]}</span>}</label>;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const errors = validateCustomerForm(values, edit);
    setFieldErrors(errors);
    setError('');
    if (Object.keys(errors).length) return;

    setIsSubmitting(true);
    try {
      if (edit) await api.put(`/customers/${id}`, customerPayload(values, true));
      else {
        const duplicate = await api.get('/customers/check-enquiry', { params: { mobile: values.mobile.replace(/\D/g, ''), email: values.email.trim() || undefined, productKey: values.preferredLoanType } });
        if (duplicate.data.data.duplicate) {
          setError('This customer already has an enquiry for this product.');
          return;
        }
        await api.post('/customers', customerPayload(values, false));
      }
      if (edit && customer && customer.lifecycleStatus !== values.lifecycleStatus && can('customers.status')) await api.patch(`/customers/${id}/status`, { lifecycleStatus: values.lifecycleStatus });
      if (!edit) {
        try { sessionStorage.removeItem(draftKey); } catch { /* The saved record is already confirmed by the API. */ }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['customers'] }),
          queryClient.invalidateQueries({ queryKey: ['customer-stats'] }),
        ]);
      }
      nav(edit ? `/customers/${id}` : '/customers');
    } catch (cause) {
      setError(errorMessage(cause, 'Unable to save customer.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const employmentDetails = (() => {
    switch (values.employmentType) {
      case 'Salary':
        return <section className="grid gap-4 rounded-xl border bg-white p-5 md:grid-cols-2"><h2 className="md:col-span-2 text-lg font-semibold">Employment Details</h2>{Input({ name: 'organizationName', label: 'Company Name' })}{Input({ name: 'monthlyIncome', label: 'Net Credit Salary', type: 'number', min: 0 })}{Input({ name: 'workLocation', label: 'Work Location' })}{Input({ name: 'existingEmi', label: 'Existing EMI', type: 'number', min: 0 })}</section>;
      case 'Self Employed':
        return <section className="grid gap-4 rounded-xl border bg-white p-5 md:grid-cols-2"><h2 className="md:col-span-2 text-lg font-semibold">Business Details</h2>{Input({ name: 'organizationName', label: 'Company / Business Name' })}{Input({ name: 'designation', label: 'Constitution' })}{Textarea({ name: 'businessAddress', label: 'Business Address' })}{Input({ name: 'gstDetails', label: 'GST Details' })}{Input({ name: 'msmeDetails', label: 'MSME Details' })}</section>;
      case 'Professional':
        return <section className="grid gap-4 rounded-xl border bg-white p-5 md:grid-cols-2"><h2 className="md:col-span-2 text-lg font-semibold">Professional Details</h2>{Select({ name: 'professionalType', label: 'CA / Doctor', required: true, children: <><option value="">Select CA or Doctor</option><option value="CA">CA</option><option value="Doctor">Doctor</option></> })}{Input({ name: 'registrationNumber', label: 'Registration Number' })}{Input({ name: 'businessVintageMonths', label: 'Business Vintage (months)', type: 'number', min: 0 })}{Input({ name: 'netReceipt', label: 'Net Receipt', type: 'number', min: 0 })}{Input({ name: 'existingEmi', label: 'Existing EMI', type: 'number', min: 0 })}{Textarea({ name: 'businessAddress', label: 'Working Address' })}</section>;
      default:
        return null;
    }
  })();

  return <form onSubmit={submit} autoComplete="off" className="mx-auto max-w-3xl space-y-5" noValidate>
    <header>
      <h1 className="text-3xl font-bold">{edit ? 'Edit customer' : 'Add customer'}</h1>
      <p className="text-sm text-slate-500">Business ID is generated automatically.</p>
    </header>

    <section className="grid gap-4 rounded-xl border bg-white p-5 md:grid-cols-2">
      <h2 className="md:col-span-2 text-lg font-semibold">Personal and Contact</h2>
      {Input({ name: 'fullName', label: 'Full Name', required: !edit, autoComplete: 'name' })}
      <label><FieldLabel label="Mobile" required={!edit}/><input name="mobile" type="tel" autoComplete="tel" inputMode="numeric" maxLength={10} value={values.mobile} onChange={event => update('mobile', event.target.value.replace(/\D/g, '').slice(0, 10))} className={inputClass} aria-invalid={Boolean(fieldErrors.mobile)}/>{fieldErrors.mobile && <span className="mt-1 block text-sm text-rose-700">{fieldErrors.mobile}</span>}</label>
      {Input({ name: 'email', label: 'Email', type: 'email', autoComplete: 'email' })}
      {!edit && identityLookup.data?.customer && <aside className="md:col-span-2 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900" role="status"><strong>Existing customer found:</strong> {identityLookup.data.customer.fullName} · {identityLookup.data.customer.businessId} · {identityLookup.data.customer.mobile}. A different product enquiry will reuse this Customer ID and create a separate Lead.</aside>}
    </section>

    <section className="rounded-xl border bg-white p-5">
      <h2 className="text-lg font-semibold">Employment Type</h2>
      <label className="mt-4 block max-w-md"><FieldLabel label="Employment Type" required={!edit}/><select name="employmentType" value={values.employmentType} onChange={event => update('employmentType', event.target.value)} className={inputClass} aria-invalid={Boolean(fieldErrors.employmentType)}><option value="">Select employment type</option>{employmentTypes.map(type => <option key={type} value={type}>{type}</option>)}</select>{fieldErrors.employmentType && <span className="mt-1 block text-sm text-rose-700">{fieldErrors.employmentType}</span>}</label>
    </section>

    {employmentDetails}

    <section className="grid gap-4 rounded-xl border bg-white p-5 md:grid-cols-2">
      <h2 className="md:col-span-2 text-lg font-semibold">Address</h2>
      {Textarea({ name: 'addressLine', label: 'Current Address' })}
      {Input({ name: 'city', label: 'City' })}{Input({ name: 'state', label: 'State' })}{Input({ name: 'pincode', label: 'Pincode' })}
    </section>

    <section className="grid gap-4 rounded-xl border bg-white p-5 md:grid-cols-2">
      <h2 className="md:col-span-2 text-lg font-semibold">Financial and Loan Details</h2>
      {Input({ name: 'requestedLoanAmount', label: 'Loan Amount Required', type: 'number', min: 0, required: !edit })}
      {Select({ name: 'preferredLoanType', label: 'Type of Loan', required: !edit, children: <><option value="">Select loan type</option>{loanTypes.map(name => <option key={name} value={name}>{name}</option>)}</> })}
      {values.preferredLoanType === 'Other' && Input({ name: 'otherLoanName', label: 'Loan Type Name', required: true })}
      {Select({ name: 'followUpType', label: 'Follow-Up Type', required: !edit, children: <><option value="">Select follow-up type</option>{Object.keys(followUpStatuses).map(type => <option key={type} value={type}>{type}</option>)}</> })}
      {Select({ name: 'currentStatus', label: 'Current Status', required: !edit, children: <><option value="">Select current status</option>{(followUpStatuses[values.followUpType as keyof typeof followUpStatuses] ?? []).filter(status => edit || status !== 'Fully Disbursement').map(status => <option key={status} value={status}>{status}</option>)}</> })}
      {!edit && <p className="md:col-span-2 -mt-2 text-xs text-slate-500">Fully disbursed loans are recorded from the Lead follow-up or Application workflow with the verified disbursed amount.</p>}
      {Select({ name: 'leadSourceType', label: 'Lead Source', required: !edit, children: <><option value="">Select lead source</option><option value="Employed">Employee</option><option value="Connected">Channel</option><option value="Online">Online</option><option value="Branch">Branch</option><option value="DSA">DSA</option></> })}
      {values.leadSourceType === 'Employed' && <label><FieldLabel label="Employee Name" required/><select name="employeeName" required value={values.employeeName} onChange={event => update('employeeName', event.target.value)} className={inputClass} aria-invalid={Boolean(fieldErrors.employeeName)}><option value="">{refs.isLoading ? 'Loading active employees…' : 'Select employee'}</option>{values.employeeName && !refs.data?.users.some(item => `${item.firstName} ${item.lastName ?? ''}`.trim() === values.employeeName) && <option value={values.employeeName}>{values.employeeName} (existing)</option>}{refs.data?.users.map(item => <option key={item.id} value={`${item.firstName} ${item.lastName ?? ''}`.trim()}>{item.firstName} {item.lastName ?? ''}</option>)}</select>{fieldErrors.employeeName && <span className="mt-1 block text-sm text-rose-700">{fieldErrors.employeeName}</span>}</label>}
      {values.leadSourceType === 'Connected' && Input({ name: 'channelName', label: 'Channel Name', required: !edit })}
      {values.leadSourceType === 'Branch' && Input({ name: 'branchName', label: 'Branch Name', required: true })}
      {values.leadSourceType === 'DSA' && Input({ name: 'dsaName', label: 'DSA Name', required: true })}
      {values.leadSourceType === 'Online' && <>{Select({ name: 'onlineSourceName', label: 'Source Name', required: !edit, children: <><option value="">Select source</option>{['Website', 'WhatsApp', 'Google', 'Branch', 'DSA', 'Other'].map(item => <option key={item}>{item}</option>)}</> })}{values.onlineSourceName === 'Other' && Input({ name: 'onlineSourceOther', label: 'Custom Source Name', required: !edit })}</>}
      {Textarea({ name: 'remark', label: 'Remark' })}
      {edit && !values.intakeLeadId && (detail.data?.leads.length ?? 0) > 1 && Select({ name: 'intakeLeadId', label: 'Existing Lead to Synchronize', children: <><option value="">Select linked lead</option>{detail.data?.leads.map(lead => <option key={lead.id} value={lead.id}>{lead.businessId} — {lead.product?.name ?? 'Lead'}</option>)}</> })}
    </section>

    {error && <p className="rounded border border-rose-200 bg-rose-50 p-3 text-rose-700" role="alert">{error}</p>}
    <button disabled={isSubmitting} className="rounded bg-brand px-5 py-2.5 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60">{isSubmitting ? 'Saving customer…' : 'Save customer'}</button>
  </form>;
}

export function CustomerDetailPage() {
  const { id } = useParams(); const { can } = useAuth(); const [tab, setTab] = useState('Overview');
  const query = useQuery({ queryKey: ['customer', id], queryFn: async () => (await api.get(`/customers/${id}`)).data.data as CustomerDetail, enabled: !!id && can('customers.view') });
  const ownership = useQuery({ queryKey: ['customer-ownership', id], queryFn: async () => (await api.get(`/customers/${id}/ownership`)).data.data as Ownership, enabled: !!id && can('customers.view') });
  const audit = useQuery({ queryKey: ['customer-audit', id], queryFn: async () => (await api.get(`/customers/${id}/audit-history`)).data.data as CustomerAudit[], enabled: !!id && can('audit.view') });
  const refs = useCustomerRefs(can('customers.assign'));
  if (!can('customers.view')) return <ApiError />;
  if (query.isLoading) return <Loading />;
  if (query.isError) return <ApiError />;
  if (!query.data) return <Empty />;
  const data = query.data; const customer = data.customer;
  const updateOwnership = async (url: string, payload: object) => { try { await api.patch(url, payload); await Promise.all([query.refetch(), ownership.refetch(), audit.refetch()]); } catch (error) { window.alert(errorMessage(error)); } };
  const tabs = ['Overview', 'Ownership', 'Personal Details', 'Contact Details', 'Financial Details', 'Leads', 'Loan Applications', 'Documents', 'Tasks', 'Follow-ups', 'Activity / History'];
  const cards = (items: Record<string, string | number | undefined | null>) => <div className="grid gap-3 md:grid-cols-3">{Object.entries(items).map(([name, value]) => <div className="rounded-lg border bg-white p-4" key={name}><p className="text-xs uppercase text-slate-500">{name}</p><p className="mt-1 font-medium">{value || '—'}</p></div>)}</div>;
  const table = (headers: string[], body: React.ReactNode) => <div className="overflow-x-auto rounded-lg border bg-white"><table className="min-w-full text-left text-sm"><thead className="bg-slate-50"><tr>{headers.map(header => <th className="p-3" key={header}>{header}</th>)}</tr></thead><tbody>{body}</tbody></table></div>;
  let content: React.ReactNode;
  if (tab === 'Ownership') content = <div className="space-y-5">{ownership.isLoading ? <Loading /> : ownership.isError ? <ApiError /> : cards({ 'Created By': ownership.data?.createdBy?.name ?? 'Unknown', 'Created By Role': ownership.data?.createdBy?.roles.join(', ') ?? 'Not available', 'Created At': dateTime(ownership.data?.createdAt), 'Assigned To': ownership.data?.assignedTo?.name ?? 'Unassigned', 'Assignment Role': ownership.data?.assignedTo?.roles.join(', ') ?? '—', 'Assigned At': dateTime(ownership.data?.assignedAt ?? undefined), 'Lifecycle status': label(ownership.data?.lifecycleStatus) })}{can('customers.status') && <section className="rounded-lg border bg-white p-4"><label className="text-sm font-medium">Lifecycle status<select className="ml-3 rounded border p-2" value={customer.lifecycleStatus} onChange={event => void updateOwnership(`/customers/${id}/status`, { lifecycleStatus: event.target.value })}>{customerStatuses.map(status => <option value={status} key={status}>{label(status)}</option>)}</select></label></section>}{can('customers.assign') && <section className="rounded-lg border bg-white p-4"><label className="text-sm font-medium">Assign customer<select className="ml-3 rounded border p-2" defaultValue="" onChange={event => { const user = refs.data?.users.find(item => item.id === event.target.value); if (user?.branchId) void updateOwnership(`/customers/${id}/assign`, { assignedRmId: user.id, branchId: user.branchId }); }}><option value="">Select employee</option>{refs.data?.users.filter(user => user.branchId).map(user => <option value={user.id} key={user.id}>{user.firstName} {user.lastName ?? ''}</option>)}</select></label></section>}</div>;
  else if (tab === 'Overview') content = <div className="space-y-5">{cards({ 'Customer ID': customer.businessId, 'Lifecycle status': label(customer.lifecycleStatus), 'Follow-Up Type': customer.followUpType, 'Current Status': customer.currentStatus, 'Assigned RM': customer.assignedRm ? `${customer.assignedRm.firstName} ${customer.assignedRm.lastName ?? ''}` : 'Unassigned', Branch: customer.branch?.name, 'Type of Loan': customer.preferredLoanType ?? customer.preferredProduct?.name, 'Loan Type Name': (customer.preferredLoanType ?? customer.preferredProduct?.name) === 'Other' ? customer.loanPurpose : undefined, Created: dateTime((customer as Customer & { createdAt?: string }).createdAt), Updated: dateTime((customer as Customer & { updatedAt?: string }).updatedAt) })}<section className="grid gap-3 md:grid-cols-3">{Object.entries(data.loanSummary).map(([name, value]) => <div className="rounded-lg border bg-white p-4" key={name}><p className="text-xs uppercase text-slate-500">{label(name)}</p><p className="mt-1 text-xl font-bold">{name.toLowerCase().includes('amount') ? money(value) : value}</p></div>)}</section></div>;
  else if (tab === 'Personal Details') content = cards({ Name: customer.fullName, DOB: customer.dob, Gender: customer.gender, 'PAN (masked)': customer.pan, Aadhaar: customer.aadhaar, 'Aadhaar status': customer.aadhaarStatus, Tags: customer.tags?.join(', ') });
  else if (tab === 'Contact Details') content = cards({ Mobile: customer.mobile, 'Alternate mobile': customer.alternateMobile, Email: customer.email, Address: customer.addressLine, City: customer.city, State: customer.state, Pincode: customer.pincode });
  else if (tab === 'Financial Details') content = cards({ 'Employment type': customer.employmentType, 'Company / Practice': customer.employmentType === 'Professional' ? undefined : customer.organizationName, 'Professional type': customer.professionalType, 'Registration number': customer.registrationNumber, Designation: customer.designation, 'GST details': customer.gstDetails, 'MSME details': customer.msmeDetails, 'Net credit salary': customer.employmentType === 'Salary' ? money(customer.monthlyIncome) : undefined, 'Working address': customer.businessAddress, 'Requested amount': money(customer.requestedLoanAmount), 'Lead source': customer.leadSourceType === 'Employed' ? 'Employee' : customer.leadSourceType, 'Employee name': customer.employeeName, 'Channel name': customer.leadSourceType === 'Connected' ? customer.channelName : undefined, 'Branch name': customer.leadSourceType === 'Branch' ? customer.channelName : undefined, 'DSA name': customer.leadSourceType === 'DSA' ? customer.channelName : undefined, 'Online source': customer.onlineSourceName, });
  else if (tab === 'Leads') content = data.leads.length ? table(['Lead ID', 'Product', 'Requested', 'Status', 'Created By', 'Assigned', 'Created', 'Lead History', 'Action'], data.leads.map(lead => <tr className="border-t" key={lead.id}><td className="p-3">{lead.businessId}</td><td className="p-3">{lead.product?.name ?? '—'}</td><td className="p-3">{money(lead.requiredAmount)}</td><td className="p-3">{lead.currentStatus ?? label(lead.status)}</td><td className="p-3">{lead.createdBy ? `${lead.createdBy.firstName} ${lead.createdBy.lastName ?? ''}` : 'Unknown'}</td><td className="p-3">{lead.assignedTo ? `${lead.assignedTo.firstName} ${lead.assignedTo.lastName ?? ''}` : 'Unassigned'}</td><td className="p-3">{dateTime(lead.createdAt)}</td><td className="p-3">{lead.auditHistory?.length ? <details><summary className="cursor-pointer text-brand">{lead.auditHistory.length} updates</summary><ol className="mt-2 min-w-48 space-y-2">{lead.auditHistory.map(event => <li className="border-l-2 border-slate-200 pl-2" key={event.id}><p>{label(event.action)}{event.newValue?.currentStatus ? ` · ${String(event.newValue.currentStatus)}` : ''}</p><p className="text-xs text-slate-500">{dateTime(event.createdAt)}</p></li>)}</ol></details> : '—'}</td><td className="p-3"><Link className="text-brand" to={`/leads/${lead.id}`}>View</Link></td></tr>)) : <Empty />;
  else if (tab === 'Loan Applications') content = data.loans.length ? table(['Application ID', 'Product', 'Lender', 'Requested', 'Approved', 'Status', 'Created', 'Action'], data.loans.map(loan => <tr className="border-t" key={loan.id}><td className="p-3">{loan.businessId}</td><td className="p-3">{loan.product?.name ?? '—'}</td><td className="p-3">{loan.lender?.name ?? '—'}</td><td className="p-3">{money(loan.requestedAmount)}</td><td className="p-3">{money(loan.approvedAmount)}</td><td className="p-3">{label(loan.status)}</td><td className="p-3">{dateTime(loan.createdAt)}</td><td className="p-3"><Link className="text-brand" to={`/applications/${loan.id}`}>View</Link></td></tr>)) : <Empty />;
  else if (tab === 'Documents') content = data.documents.length ? table(['Document', 'Type', 'Status', 'Verification', 'Created'], data.documents.map(document => <tr className="border-t" key={document.id}><td className="p-3">{document.document?.originalFileName ?? document.document?.businessId ?? '—'}</td><td className="p-3">{document.documentType}</td><td className="p-3">{label(document.document?.status)}</td><td className="p-3">{label(document.verificationStatus)}</td><td className="p-3">{dateTime(document.createdAt)}</td></tr>)) : <Empty />;
  else if (tab === 'Tasks') content = data.tasks.length ? table(['Task', 'Status', 'Priority', 'Assigned', 'Due', 'Created'], data.tasks.map(task => <tr className="border-t" key={task.id}><td className="p-3">{task.title}</td><td className="p-3">{label(task.status)}</td><td className="p-3">{label(task.priority)}</td><td className="p-3">{task.assignedTo ? `${task.assignedTo.firstName} ${task.assignedTo.lastName ?? ''}` : 'Unassigned'}</td><td className="p-3">{dateTime(task.dueDate)}</td><td className="p-3">{dateTime(task.createdAt)}</td></tr>)) : <Empty />;
  else if (tab === 'Follow-ups') content = data.followUps.length ? table(['Scheduled', 'Channel', 'Status', 'Notes'], data.followUps.map(followUp => <tr className="border-t" key={followUp.id}><td className="p-3">{dateTime(followUp.scheduledAt)}</td><td className="p-3">{label(followUp.channel)}</td><td className="p-3">{followUp.completedAt ? 'Completed' : 'Pending'}</td><td className="p-3">{followUp.notes ?? '—'}</td></tr>)) : <Empty />;
  else content = <div className="space-y-3">{can('audit.view') && audit.data?.map(item => <article className="rounded-lg border bg-white p-4" key={`audit-${item.id}`}><p className="font-medium">{label(item.action)}</p><p className="mt-1 text-sm text-slate-600">Performed by: {item.performedBy?.name ?? 'Unknown'}{item.performedBy?.roles.length ? ` · ${item.performedBy.roles.join(', ')}` : ''}</p><p className="mt-2 text-xs text-slate-500">{dateTime(item.createdAt)}</p></article>)}{[...data.activities.map(activity => ({ id: activity.id, title: label(activity.type), detail: activity.description, createdAt: activity.createdAt })), ...data.notes.map(note => ({ id: `note-${note.id}`, title: 'Internal note', detail: note.note, createdAt: note.createdAt }))].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).map(item => <article className="rounded-lg border bg-white p-4" key={item.id}><p className="font-medium">{item.title}</p><p className="mt-1 text-sm text-slate-600">{item.detail}</p><p className="mt-2 text-xs text-slate-500">{dateTime(item.createdAt)}</p></article>)}{data.activities.length + data.notes.length === 0 && (!can('audit.view') || !audit.data?.length) && <Empty />}</div>;
  return <div className="mx-auto max-w-7xl space-y-5"><Link className="text-brand" to="/customers">← Back to Customers</Link><header className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-3xl font-bold">{customer.fullName}</h1><p className="text-slate-500">{customer.businessId} · {customer.mobile}</p></div>{can('customers.update') && <Link to={`/customers/${id}/edit`} className="rounded bg-brand px-4 py-2 text-white">Edit customer</Link>}</header><nav className="flex gap-2 overflow-x-auto border-b">{tabs.map(item => <button className={`whitespace-nowrap border-b-2 px-3 py-3 text-sm ${tab === item ? 'border-brand text-brand' : 'border-transparent text-slate-600'}`} key={item} onClick={() => setTab(item)}>{item}</button>)}</nav>{content}</div>;
}

export function LeadsPage() {
  const { can } = useAuth(); const [filters, setFilters] = useState({ search: '', status: '', customerId: '', sourceId: '', productId: '', assignedToId: '' }); const [page, setPage] = useState(1); const [sharingLead, setSharingLead] = useState<Lead | null>(null); const refs = useLeadRefs(can('leads.view')); const query = useQuery({ queryKey: ['leads', filters, page], queryFn: async () => (await api.get('/leads', { params: { ...filters, ...leadStatusQueryParams(filters.status), page, limit: 10 } })).data, enabled: can('leads.view'), retry: false }); if (!can('leads.view')) return <ApiError />; const update = (key: string, value: string) => { setFilters(current => ({ ...current, [key]: value })); setPage(1); }; const rows: Lead[] = query.data?.data ?? []; const pagination = query.data?.pagination; return <div className="space-y-4"><header className="flex justify-between"><div><h1 className="text-2xl font-bold">Leads</h1><p className="text-sm text-slate-500">Track and progress customer loan enquiries.</p></div><div className="flex flex-wrap items-center gap-2"><CrmExportButton kind="leads" />{can('leads.create') && <Link to="/leads/new" className="rounded bg-brand px-4 py-2 text-white">Add Lead</Link>}</div></header><section className="grid gap-3 rounded border bg-white p-4 md:grid-cols-3"><input value={filters.search} onChange={event => update('search', event.target.value)} placeholder="Search lead, customer, mobile" className="rounded border p-2"/><select value={filters.status} onChange={event => update('status', event.target.value)} className="rounded border p-2"><option value="">All statuses</option>{[...leadStatuses, ...currentStatusOptions.map(currentStatusFilterValue)].map(item => { const current = currentStatusFromFilter(item); return <option key={item} value={item}>{current ?? label(item)}</option>; })}</select><select value={filters.customerId} onChange={event => update('customerId', event.target.value)} className="rounded border p-2"><option value="">All customers</option>{refs.data?.customers?.map((item: Ref) => <option key={item.id} value={item.id}>{item.fullName}</option>)}</select><select value={filters.sourceId} onChange={event => update('sourceId', event.target.value)} className="rounded border p-2"><option value="">All sources</option>{refs.data?.leadSources?.map((item: Ref) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select value={filters.productId} onChange={event => update('productId', event.target.value)} className="rounded border p-2"><option value="">All products</option>{refs.data?.products?.map((item: Ref) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select value={filters.assignedToId} onChange={event => update('assignedToId', event.target.value)} className="rounded border p-2"><option value="">All employees</option>{refs.data?.users?.map((item: Ref) => <option key={item.id} value={item.id}>{item.firstName} {item.lastName}</option>)}</select></section>{query.isError ? <ApiError /> : <div className="overflow-x-auto rounded border bg-white"><table className="min-w-full text-left text-sm"><thead className="bg-slate-50"><tr>{['Lead ID', 'Customer', 'Mobile', 'Product', 'Requested', 'Current Status', 'Assigned', 'Created', 'Actions'].map(item => <th className="p-3" key={item}>{item}</th>)}</tr></thead><tbody>{query.isLoading ? <tr><td colSpan={9}><Loading /></td></tr> : rows.length === 0 ? <tr><td colSpan={9}><Empty /></td></tr> : rows.map(lead => <tr className="border-t" key={lead.id}><td className="p-3">{lead.businessId}</td><td className="p-3">{lead.customer?.fullName ?? '—'}</td><td className="p-3">{lead.customer?.mobile ?? '—'}</td><td className="p-3">{lead.product?.name ?? '—'}</td><td className="p-3">{money(lead.requiredAmount)}</td><td className="p-3"><span className="whitespace-nowrap rounded-full bg-cyan-50 px-2 py-1 text-xs font-medium text-cyan-700">{lead.currentStatus ?? '—'}</span></td><td className="p-3">{lead.assignedTo?.firstName ?? 'Unassigned'}</td><td className="p-3">{dateTime(lead.createdAt)}</td><td className="space-x-2 whitespace-nowrap p-3"><Link className="text-brand" to={`/leads/${lead.id}`}>View</Link>{can('leads.share') && <button className="text-brand" onClick={() => setSharingLead(lead)}>Share</button>}{can('leads.update') && <Link className="text-brand" to={`/leads/${lead.id}/edit`}>Edit</Link>}</td></tr>)}</tbody></table></div>}{pagination && <div className="flex justify-between"><span>Page {pagination.page} of {pagination.totalPages || 1} · {pagination.total} leads</span><span className="space-x-2"><button disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button><button disabled={page >= pagination.totalPages} onClick={() => setPage(page + 1)}>Next</button></span></div>}{sharingLead && <ShareLeadDialog lead={sharingLead} onClose={() => setSharingLead(null)} onShared={() => query.refetch()} />}</div>;
}

export function NewLeadPage() { return <LeadForm title="Create Lead" />; }
export function EditLeadPage() { const { id } = useParams(); const { can } = useAuth(); const query = useQuery({ queryKey: ['lead', id], queryFn: async () => (await api.get(`/leads/${id}`)).data.data as Lead, enabled: !!id && can('leads.view'), retry: false }); if (!can('leads.update')) return <ApiError />; if (query.isLoading) return <Loading />; if (query.isError) return isRevokedLeadAccessError(query.error) ? <RevokedLeadAccess /> : <ApiError />; return query.data ? <LeadForm title="Edit Lead" lead={query.data} /> : <Empty />; }
function LeadFollowUpEditor({ lead, onSaved }: { lead: Lead; onSaved: () => Promise<unknown> }) {
  const [followUpType, setFollowUpType] = useState(lead.snapshot?.enquiry?.followUpType ?? lead.customer?.followUpType ?? '');
  const [currentStatus, setCurrentStatus] = useState(lead.snapshot?.enquiry?.currentStatus ?? lead.customer?.currentStatus ?? lead.currentStatus ?? '');
  const [actualDisbursedAmount, setActualDisbursedAmount] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const statuses = followUpStatuses[followUpType as keyof typeof followUpStatuses] ?? [];

  useEffect(() => {
    setFollowUpType(lead.snapshot?.enquiry?.followUpType ?? lead.customer?.followUpType ?? '');
    setCurrentStatus(lead.snapshot?.enquiry?.currentStatus ?? lead.customer?.currentStatus ?? lead.currentStatus ?? '');
  }, [lead.snapshot?.enquiry?.followUpType, lead.snapshot?.enquiry?.currentStatus, lead.customer?.followUpType, lead.customer?.currentStatus, lead.currentStatus]);

  const save = async () => {
    setSaving(true);
    setMessage('');
    try {
      await api.patch(`/leads/${lead.id}/follow-up`, { followUpType, currentStatus, ...(currentStatus === 'Fully Disbursement' ? { actualDisbursedAmount: Number(actualDisbursedAmount) } : {}) });
      setMessage('Follow-up details saved.');
      await onSaved();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return <section className="space-y-3 rounded-lg border bg-white p-5">
    <div><h2 className="text-lg font-semibold">Follow-up Details</h2><p className="text-sm text-slate-500">Update the follow-up type and its current status.</p></div>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="space-y-1"><span className="text-sm font-medium">Follow-up Type</span><select required value={followUpType} onChange={event => { setFollowUpType(event.target.value); setCurrentStatus(''); }} className="w-full rounded border p-3"><option value="">Select follow-up type</option>{Object.keys(followUpStatuses).map(type => <option key={type} value={type}>{type}</option>)}</select></label>
      <label className="space-y-1"><span className="text-sm font-medium">Current Status</span><select required disabled={!followUpType} value={currentStatus} onChange={event => setCurrentStatus(event.target.value)} className="w-full rounded border p-3"><option value="">Select current status</option>{statuses.map(status => <option key={status} value={status}>{status}</option>)}</select></label>
    </div>
    {currentStatus === 'Fully Disbursement' && <label className="block max-w-sm space-y-1"><span className="text-sm font-medium">Actual disbursed amount (₹)</span><input required type="number" min="0.01" step="0.01" inputMode="decimal" value={actualDisbursedAmount} onChange={event => setActualDisbursedAmount(event.target.value)} placeholder="Enter actual amount paid" className="w-full rounded border p-3" /><span className="block text-xs text-slate-500">This creates one immutable, fully-disbursed application record for amount performance.</span></label>}
    <div className="flex flex-wrap items-center gap-3"><button disabled={saving || !followUpType || !currentStatus || (currentStatus === 'Fully Disbursement' && (!Number.isFinite(Number(actualDisbursedAmount)) || Number(actualDisbursedAmount) <= 0))} onClick={() => void save()} className="rounded bg-brand px-4 py-2 text-white disabled:opacity-60">{saving ? 'Saving…' : 'Save follow-up'}</button>{message && <p role="status" className="text-sm text-slate-600">{message}</p>}</div>
  </section>;
}
function LeadForm({ title, lead }: { title: string; lead?: Lead }) {
  const nav = useNavigate();
  const { can } = useAuth();
  const refs = useLeadRefs(Boolean(lead ? can('leads.update') : can('leads.create')), lead?.id);
  const [productId, setProductId] = useState(lead?.productId ?? '');
  const [customerId, setCustomerId] = useState(lead?.customerId ?? '');
  const [sourceId, setSourceId] = useState(lead?.sourceId ?? '');
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const sourceDetails = lead?.snapshot?.sourceDetails;
  const legacyEnquiry = lead?.snapshot?.enquiry;
  useEffect(() => {
    if (lead?.sourceId || sourceId || !refs.data?.leadSources?.length) return;
    const sourceType = legacyEnquiry?.leadSourceType;
    const name = sourceType === 'Employed' ? 'Employee' : sourceType === 'Online' ? String(legacyEnquiry?.onlineSourceName ?? '') : sourceType === 'Connected' ? String(legacyEnquiry?.channelName ?? '') : sourceType;
    if (sourceType === 'Employed' && !refs.data.users.some((person: Ref) => `${person.firstName} ${person.lastName ?? ''}`.trim() === legacyEnquiry?.employeeName)) return;
    const inferred = refs.data.leadSources.find((item: Ref) => item.name?.toLowerCase() === name?.toLowerCase());
    if (inferred) setSourceId(inferred.id);
  }, [lead?.sourceId, legacyEnquiry, refs.data, sourceId]);
  const fields = useQuery({
    queryKey: ['product-fields', productId],
    queryFn: async () => (await api.get(`/products/${productId}/fields`)).data.data as ProductField[],
    enabled: Boolean(productId),
  });
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError('');
    setIsSaving(true);
    const form = new FormData(event.currentTarget);
    const productData: Record<string, string> = {};
    fields.data?.forEach(field => {
      const value = form.get(`dynamic.${field.fieldKey}`);
      if (typeof value === 'string' && value) productData[field.fieldKey] = value;
    });
    const payload: Record<string, unknown> = Object.fromEntries([...form.entries()].filter(([key, value]) => !key.startsWith('dynamic.') && !key.startsWith('sourceDetail.') && value !== ''));
    if (!can('leads.assign')) delete payload.assignedToId;
    if (Object.keys(productData).length) payload.productData = productData;
    const source = refs.data?.leadSources?.find((item: Ref) => item.id === sourceId);
    const employeeId = String(form.get('sourceDetail.employeeId') ?? '');
    const employeeName = (form.get('sourceDetail.employeeId') ? (event.currentTarget.elements.namedItem('sourceDetail.employeeId') as HTMLSelectElement | null)?.selectedOptions[0]?.textContent?.trim() : undefined);
    const sourceDetails = source?.name === 'Branch' ? { branchName: String(form.get('sourceDetail.branchName') ?? '').trim() } : source?.name === 'DSA' ? { dsaName: String(form.get('sourceDetail.dsaName') ?? '').trim() } : source?.name === 'Employee' ? { employeeId, employeeName } : undefined;
    if (sourceDetails) payload.sourceDetails = sourceDetails;
    try {
      const response = lead ? await api.put(`/leads/${lead.id}`, payload) : await api.post('/leads', payload);
      nav(`/leads/${lead?.id ?? response.data.data.id}`);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setIsSaving(false); }
  };
  if (refs.isError) return <ApiError />;
  const selectedSource = refs.data?.leadSources?.find((item: Ref) => item.id === sourceId);
  return <form onSubmit={submit} className="mx-auto max-w-4xl space-y-5 sm:space-y-6">
    <header className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <p className="text-xs font-semibold uppercase tracking-[0.16em] text-teal-700">Lead workspace</p>
      <h1 className="mt-1 text-2xl font-bold sm:text-3xl">{title}</h1>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-500">Manage the customer, loan and source details for this lead.</p>
    </header>
    <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-7">
      <div className="mb-6 border-b border-slate-100 pb-4">
        <h2 className="text-lg font-semibold text-slate-900">Lead details</h2>
        <p className="mt-1 text-sm text-slate-500">Fields marked <span className="font-semibold text-rose-600">*</span> are required.</p>
      </div>
      <div className="grid min-w-0 gap-x-6 gap-y-5 md:grid-cols-2">
        <label className="flex min-w-0 flex-col gap-1.5"><span className="text-sm font-medium text-slate-700">Customer <b className="text-rose-600">*</b></span><select required name="customerId" value={customerId} onChange={event => setCustomerId(event.target.value)} className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm shadow-sm"><option value="">{refs.isLoading ? 'Loading customers...' : 'Select customer'}</option>{refs.data?.customers?.map((item: Ref) => <option key={item.id} value={item.id}>{item.businessId} — {item.fullName}</option>)}</select></label>
        <label className="flex min-w-0 flex-col gap-1.5"><span className="text-sm font-medium text-slate-700">Loan amount <b className="text-rose-600">*</b></span><div className="relative"><span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-slate-400">₹</span><input required name="requiredAmount" type="number" min="1" defaultValue={lead?.requiredAmount} placeholder="Enter requested amount" className="min-h-11 w-full rounded-lg border border-slate-300 bg-white py-2.5 pl-8 pr-3.5 text-sm shadow-sm"/></div></label>
        <label className="flex min-w-0 flex-col gap-1.5"><span className="text-sm font-medium text-slate-700">Lead source</span><select name="sourceId" value={sourceId} onChange={event => setSourceId(event.target.value)} className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm shadow-sm"><option value="">Select source</option>{refs.data?.leadSources?.map((item: Ref) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="flex min-w-0 flex-col gap-1.5"><span className="text-sm font-medium text-slate-700">Campaign</span><select name="campaignId" defaultValue={lead?.campaignId ?? ''} className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm shadow-sm"><option value="">Select campaign</option>{refs.data?.campaigns?.map((item: Ref) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="flex min-w-0 flex-col gap-1.5"><span className="text-sm font-medium text-slate-700">Loan product</span><select name="productId" value={productId} onChange={event => setProductId(event.target.value)} className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm shadow-sm"><option value="">Select product</option>{refs.data?.products?.map((item: Ref) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        {can('leads.assign') && <label className="flex min-w-0 flex-col gap-1.5"><span className="text-sm font-medium text-slate-700">Assigned employee</span><select name="assignedToId" defaultValue={lead?.assignedToId ?? ''} className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm shadow-sm"><option value="">Select employee</option>{refs.data?.users?.map((item: Ref) => <option key={item.id} value={item.id}>{item.firstName} {item.lastName}</option>)}</select></label>}
        <label className="flex min-w-0 flex-col gap-1.5"><span className="text-sm font-medium text-slate-700">Status</span><select name="status" defaultValue={lead?.status ?? 'new'} className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm shadow-sm">{leadStatuses.map(item => <option key={item} value={item}>{label(item)}</option>)}</select></label>
        {selectedSource?.name === 'Branch' && <label className="flex min-w-0 flex-col gap-1.5"><span className="text-sm font-medium text-slate-700">Branch name <b className="text-rose-600">*</b></span><input required name="sourceDetail.branchName" defaultValue={sourceDetails?.branchName ?? legacyEnquiry?.channelName ?? ''} placeholder="Enter branch name" className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm shadow-sm"/></label>}
        {selectedSource?.name === 'DSA' && <label className="flex min-w-0 flex-col gap-1.5"><span className="text-sm font-medium text-slate-700">DSA name <b className="text-rose-600">*</b></span><input required name="sourceDetail.dsaName" defaultValue={sourceDetails?.dsaName ?? legacyEnquiry?.channelName ?? ''} placeholder="Enter DSA name" className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm shadow-sm"/></label>}
        {selectedSource?.name === 'Employee' && <label className="flex min-w-0 flex-col gap-1.5"><span className="text-sm font-medium text-slate-700">Employee <b className="text-rose-600">*</b></span><select required name="sourceDetail.employeeId" defaultValue={sourceDetails?.employeeId ?? refs.data?.users?.find((person: Ref) => `${person.firstName} ${person.lastName ?? ''}`.trim() === (sourceDetails?.employeeName ?? legacyEnquiry?.employeeName))?.id ?? ''} className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm shadow-sm"><option value="">{refs.isLoading ? 'Loading active employees...' : 'Select active employee'}</option>{refs.data?.users?.map((item: Ref) => <option key={item.id} value={item.id}>{item.firstName} {item.lastName}</option>)}</select></label>}
        {!sourceId && legacyEnquiry?.leadSourceType === 'Employed' && legacyEnquiry.employeeName && <p className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm leading-6 text-blue-900 md:col-span-2">Existing customer intake source: <strong>Employee · {legacyEnquiry.employeeName}</strong></p>}
        {fields.isLoading && <p className="text-sm text-slate-500 md:col-span-2">Loading product fields…</p>}
        {fields.isError && <p className="text-sm text-rose-700 md:col-span-2">Unable to load product fields.</p>}
        {fields.data?.map(field => <label className="flex min-w-0 flex-col gap-1.5" key={field.id}><span className="text-sm font-medium text-slate-700">{field.label}{field.isRequired ? <b className="ml-1 text-rose-600">*</b> : null}</span>{field.fieldType === 'select' ? <select required={field.isRequired} name={`dynamic.${field.fieldKey}`} defaultValue={String(lead?.snapshot?.productData?.[field.fieldKey] ?? '')} className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm shadow-sm"><option value="">Select {field.label}</option>{field.options?.map(option => <option key={String(option)} value={String(option)}>{String(option)}</option>)}</select> : <input required={field.isRequired} name={`dynamic.${field.fieldKey}`} type={field.fieldType === 'number' ? 'number' : 'text'} defaultValue={String(lead?.snapshot?.productData?.[field.fieldKey] ?? '')} className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm shadow-sm"/>}</label>)}
        <label className="flex min-w-0 flex-col gap-1.5 md:col-span-2"><span className="text-sm font-medium text-slate-700">Internal notes</span><textarea name="notes" rows={4} defaultValue={lead?.snapshot?.notes} placeholder="Add a note about this lead" className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-3 text-sm leading-6 shadow-sm"/></label>
      </div>
    </section>
    {error && <p className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800" role="alert">{error}</p>}
    <footer className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-end">
      <button disabled={isSaving} className="inline-flex min-h-11 items-center justify-center rounded-lg bg-brand px-5 py-2.5 text-sm font-semibold text-white shadow-sm disabled:cursor-wait disabled:opacity-60">{isSaving ? 'Saving lead…' : 'Save lead'}</button>
    </footer>
  </form>;
}

export function LeadDetailPage() {
  const { id } = useParams(); const nav = useNavigate(); const { can, user } = useAuth(); const refs = useLeadRefs(can('leads.view'));
  const query = useQuery({ queryKey: ['lead-detail', id], queryFn: async () => (await api.get(`/leads/${id}`)).data.data as Lead, enabled: !!id && can('leads.view'), retry: false });
  const [message, setMessage] = useState(''); const [shareOpen, setShareOpen] = useState(false);
  if (!can('leads.view')) return <ApiError />; if (query.isLoading) return <Loading />; if (query.isError) return isRevokedLeadAccessError(query.error) ? <RevokedLeadAccess /> : <ApiError />; if (!query.data) return <Empty />;
  const lead = query.data;
  const sourceDetails = lead.snapshot?.sourceDetails;
  const enquiry = lead.snapshot?.enquiry;
  const employeeLabel = sourceDetails?.employeeId ? refs.data?.users?.find((person: Ref) => person.id === sourceDetails.employeeId) : undefined;
  const inferredSourceName = enquiry?.leadSourceType === 'Employed' ? 'Employee' : enquiry?.leadSourceType === 'Branch' || enquiry?.leadSourceType === 'DSA' ? enquiry.leadSourceType : enquiry?.leadSourceType === 'Online' ? String(enquiry.onlineSourceName ?? 'Online') : enquiry?.leadSourceType === 'Connected' ? String(enquiry.channelName ?? 'Channel') : undefined;
  const leadSourceName = lead.source?.name ?? inferredSourceName;
  const leadSourceDetail = leadSourceName === 'Branch' ? sourceDetails?.branchName ?? enquiry?.channelName : leadSourceName === 'DSA' ? sourceDetails?.dsaName ?? enquiry?.channelName : leadSourceName === 'Employee' ? employeeLabel ? `${employeeLabel.firstName} ${employeeLabel.lastName ?? ''}`.trim() : sourceDetails?.employeeName ?? enquiry?.employeeName : undefined;
  const canUpdateFollowUp = can('leads.update') || Boolean(user && lead.shares?.some(share => !share.revokedAt && share.sharedTo.id === user.id));
  const save = async (url: string, payload: object) => { try { await api.post(url, payload); setMessage('Lead updated successfully.'); await query.refetch(); } catch (error) { setMessage(errorMessage(error)); } };
  const timeline = lead.auditHistory?.length ? lead.auditHistory.map(item => ({ id: item.id, title: label(item.action), description: item.newValue ? Object.entries(item.newValue).filter(([key]) => key !== 'notes').map(([key, value]) => `${label(key)}: ${String(value)}`).join(' · ') : '', createdAt: item.createdAt })) : [{ id: 'created', title: 'Lead created', description: '', createdAt: lead.createdAt }, { id: 'current', title: `Current status: ${lead.currentStatus ?? '—'}`, description: lead.assignedTo ? `Assigned to ${lead.assignedTo.firstName} ${lead.assignedTo.lastName ?? ''}` : 'Unassigned', createdAt: lead.updatedAt }];
  return <div className="mx-auto max-w-6xl space-y-5"><button onClick={() => nav('/leads')} className="text-brand">← Back to Leads</button><header className="flex flex-wrap justify-between gap-3"><div><h1 className="text-3xl font-bold">{lead.businessId}</h1><p className="text-slate-500">{lead.customer?.fullName ?? '—'} · {lead.customer?.mobile ?? '—'}</p></div><div className="flex flex-wrap gap-2">{can('applications.create') && <Link to={`/applications/new?leadId=${lead.id}`} className="rounded border px-4 py-2">Create Application</Link>}{can('leads.share') && <button onClick={() => setShareOpen(true)} className="rounded border border-brand px-4 py-2 text-brand">Share</button>}{can('leads.update') && <Link to={`/leads/${id}/edit`} className="rounded bg-brand px-4 py-2 text-white">Edit Lead</Link>}</div></header><section className="grid gap-3 md:grid-cols-3">{Object.entries({ Customer: lead.customer?.fullName, 'Customer mobile': lead.customer?.mobile, Source: lead.source?.name, 'Source details': leadSourceDetail, 'Channel / Campaign': lead.campaign?.name, Product: lead.product?.name, 'Requested amount': money(lead.requiredAmount), 'Follow-up type': lead.snapshot?.enquiry?.followUpType ?? lead.customer?.followUpType ?? '—', 'Current status': lead.currentStatus ?? '—', 'Assigned employee': lead.assignedTo ? `${lead.assignedTo.firstName} ${lead.assignedTo.lastName ?? ''}` : 'Unassigned', 'Internal notes': lead.snapshot?.notes, Created: dateTime(lead.createdAt), Updated: dateTime(lead.updatedAt) }).map(([name, value]) => <div className="rounded-lg border bg-white p-4" key={name}><p className="text-xs uppercase text-slate-500">{name}</p><p className={name === 'Current status' ? 'mt-1 inline-block rounded-full bg-cyan-50 px-2 py-1 text-xs font-medium text-cyan-700' : 'mt-1 font-medium'}>{value || '—'}</p></div>)}</section>{canUpdateFollowUp && <LeadFollowUpEditor key={lead.id} lead={lead} onSaved={() => query.refetch()} />}<LeadSharesPanel lead={lead} canManage={canRevokeLeadShare(user?.id, lead.assignedToId, can('leads.share'))} onChanged={() => query.refetch()} />{(can('leads.update') || can('leads.assign')) && <section className="flex flex-wrap gap-3 rounded-lg border bg-white p-4">{can('leads.update') && <select value={lead.status} onChange={event => void save(`/leads/${id}/status`, { status: event.target.value })} className="rounded border p-2">{leadStatuses.map(item => <option key={item} value={item}>{label(item)}</option>)}</select>}{can('leads.assign') && <select value={lead.assignedToId ?? ''} onChange={event => event.target.value && void save(`/leads/${id}/assign`, { assignedToId: event.target.value })} className="rounded border p-2"><option value="">Assign employee</option>{refs.data?.users?.map((item: Ref) => <option key={item.id} value={item.id}>{item.firstName} {item.lastName}</option>)}</select>}{message && <span className="self-center text-sm text-slate-600">{message}</span>}</section>}<section className="rounded-lg border bg-white p-5"><h2 className="text-lg font-semibold">Timeline</h2><div className="mt-3 space-y-3">{timeline.map(item => <article className="border-l-2 border-brand pl-4" key={item.id}><p className="font-medium">{item.title}</p>{item.description && <p className="text-sm text-slate-600">{item.description}</p>}<p className="text-xs text-slate-500">{dateTime(item.createdAt)}</p></article>)}</div></section>{shareOpen && <ShareLeadDialog lead={lead} onClose={() => setShareOpen(false)} onShared={() => query.refetch()} />}</div>;
}
