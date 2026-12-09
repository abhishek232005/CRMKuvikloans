import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { refreshCallingViews } from './calling-refresh';
import { CallingCustomerCallDetails } from '../components/CallingCustomerCallDetails';
import { isCallingSourceMappedElsewhere, sanitizeCallingImportMapping, suggestCallingImportMapping, updateCallingImportMapping } from './calling-import-mapping';
import { areAllCallingCustomersSelected, hasValidReassignmentReason, selectableCallingCustomerIds, updateCallingCustomerSelection } from './calling-assignment-selection';
import { callingAssignmentEmployees, canUseCallingEmployeeQueue, missingRequiredCallingEmployees } from './calling-employee-options';
import { chunkCallingAssignmentIds, loadAllCallingCustomerPages } from './calling-assignment-batches';
import { callingAssignmentFailureMessage } from './calling-assignment-errors';
import { selectCallingRowsByRange } from './calling-row-range';
import { callableCallingQueue, isAttemptForQueueItem, nextCallingQueueAssignmentId } from './calling-call-state';
import { callingImportFailureMessage, type CallingImportStage } from './calling-import-errors';

type Campaign = { id: string; code: string; name: string; description?: string | null; loanType: string; startsOn?: string | null; endsOn?: string | null; status: string; scopeType?: string; teams?: Array<{ id: string; name: string }>; totalCustomers?: number; assignedCustomers?: number; unassignedCustomers?: number; calledCustomers?: number; interestedCustomers?: number; pendingCustomers?: number };
type QueueItem = { assignmentId: string; campaignCustomerId: string; assignedAt: string; activeAttempt?: Attempt | null; campaign: Campaign; customer: { id: string; fullName: string; mobile: string; preferredLoanType?: string | null; requestedLoanAmount?: string | null; monthlyIncome?: string | null; city?: string | null } };
type CampaignCustomer = { campaignCustomerId: string; workflowStatus: string; customer: { id: string; fullName: string; mobile: string }; activeAssignment: { id: string; employeeId: string } | null; assignmentHistory?: Array<{ id: string; employeeId: string; employeeName: string; assignedAt: string; endedAt: string | null; reason: string | null }> };
type Employee = { id: string; firstName: string; lastName: string | null; teamId: string | null; teamName?: string | null };
type Attempt = { id: string; assignmentId?: string; campaignCustomerId?: string; customerId?: string; employeeId?: string; customer?: { id?: string; fullName: string; mobile: string }; campaign?: { id: string; code: string; name: string }; employee?: { firstName: string; lastName: string | null }; alreadyStarted?: boolean; callInitiatedAt: string; resultSavedAt?: string | null; connectionResult?: string | null; interestStatus?: string | null; callbackAt?: string | null; remarks?: string | null };
type CallbackItem = Attempt & { campaignCustomerId: string; callbackAt: string; callbackStatus: 'upcoming' | 'overdue' | 'completed'; completedAt: string | null; followup: { resultSavedAt: string; connectionResult: string | null; interestStatus: string | null } | null };
type Performance = { campaignCode: string; campaignName: string; employeeId: string; employeeName: string; attempts: number; connected: number; interested: number; callbacks: number };
type ImportBatch = { id: string; originalFileName: string; status: string; totalRows: number; validRows: number; invalidRows: number; matchedRows: number; newRows: number; duplicateRows: number; importedRows: number; reusedRows: number; createdRows: number; skippedRows: number; failedRows: number; createdAt: string };
type ImportPreviewRow = { rowNumber: number; status: string; mapped?: Record<string, unknown>; errors?: Array<{ field?: string; code: string }>; existingCustomerId?: string | null; reuseExisting?: boolean };
type CampaignTeam = { id: string; name: string; branchId?: string | null };
const box = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:p-6';
const btn = 'inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';
const input = 'min-h-11 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100';
const messageOf = (error: unknown) => (error as { response?: { data?: { message?: string } } }).response?.data?.message ?? 'The request could not be completed.';
const importRowErrorLabel = (error: { field?: string; code: string }) => {
  const field = error.field === 'fullName' ? 'Customer Name' : error.field === 'mobile' ? 'Mobile' : error.field ?? 'Row';
  const messages: Record<string, string> = { required: `${field} is required`, invalid_name: 'Customer Name must contain at least 2 characters', invalid_indian_mobile: 'Mobile must be a valid 10-digit Indian mobile number', invalid_email: 'Email address is invalid', mapped_column_not_found: `Mapped source column for ${field} was not found`, mapped_column_ambiguous: `Mapped source column for ${field} matches more than one header`, duplicate_in_file: 'Duplicate mobile or email in this file', ambiguous_customer_match: 'More than one existing Customer matches this mobile' };
  return messages[error.code] ?? error.code.replaceAll('_', ' ');
};

export function CallingPage() {
  const { can, user } = useAuth();
  const userRoles = user?.roles.map(role => role.trim().toLowerCase()) ?? [];
  const canQueue = can('calling.queue.view') && canUseCallingEmployeeQueue(userRoles) && !userRoles.some(role => ['master_admin', 'super_admin'].includes(role));
  const canAssign = can('calling.assign');
  const canReport = can('calling.reports.view');
  const canViewCampaigns = can('calling.campaigns.view');
  const canCallbacks = can('calling.callbacks.manage');
  const campaigns = useQuery({ queryKey: ['calling-campaigns'], queryFn: async () => (await api.get('/calling/campaigns')).data.data as Campaign[], enabled: canViewCampaigns });
  const queue = useQuery({ queryKey: ['calling-queue'], queryFn: async () => (await api.get('/calling/queue')).data.data as QueueItem[], enabled: canQueue });
  const report = useQuery({ queryKey: ['calling-performance'], queryFn: async () => (await api.get('/calling/reports/performance')).data.data as Performance[], enabled: canReport });
  const [callbackFilter, setCallbackFilter] = useState<'all' | 'upcoming' | 'overdue' | 'completed'>('upcoming');
  const callbacks = useQuery({ queryKey: ['calling-callbacks', callbackFilter], queryFn: async () => (await api.get('/calling/callbacks', { params: { status: callbackFilter } })).data.data as CallbackItem[], enabled: canCallbacks });
  const teams = useQuery({ queryKey: ['calling-teams'], queryFn: async () => (await api.get('/calling/teams')).data.data as CampaignTeam[], enabled: can('calling.campaigns.manage') });
  const isMasterAdmin = Boolean(user?.roles.some(role => ['master_admin', 'super_admin'].includes(role.trim().toLowerCase())));
  const [campaignId, setCampaignId] = useState('');
  const selectedCampaignId = campaignId || campaigns.data?.[0]?.id || '';
  const campaignDetails = useQuery({ queryKey: ['calling-campaign-details', selectedCampaignId], queryFn: async () => (await api.get(`/calling/campaigns/${selectedCampaignId}`)).data.data as Campaign, enabled: Boolean(selectedCampaignId) && canViewCampaigns });
  const importBatches = useQuery({ queryKey: ['calling-import-batches', selectedCampaignId], queryFn: async () => (await api.get(`/calling/campaigns/${selectedCampaignId}/imports`)).data.data as ImportBatch[], enabled: Boolean(selectedCampaignId) && can('calling.import') });
  const customers = useQuery({ queryKey: ['calling-campaign-customers', selectedCampaignId], queryFn: () => loadAllCallingCustomerPages<CampaignCustomer>(async (offset, limit) => (await api.get(`/calling/campaigns/${selectedCampaignId}/customers`, { params: { offset, limit } })).data.data as CampaignCustomer[], 1000), enabled: canAssign && Boolean(selectedCampaignId) });
  const employees = useQuery({ queryKey: ['calling-assignable-employees', selectedCampaignId], queryFn: async () => (await api.get(`/calling/campaigns/${selectedCampaignId}/assignable-employees`)).data.data as Employee[], enabled: canAssign && Boolean(selectedCampaignId) });
  const assignmentEmployees = useMemo(() => callingAssignmentEmployees(employees.data ?? []), [employees.data]);
  const missingAssignmentEmployees = missingRequiredCallingEmployees(assignmentEmployees);
  const [employeeCampaignId, setEmployeeCampaignId] = useState('');
  const employeeCampaignIds = Array.from(new Set(queue.data?.map(item => item.campaign.id) ?? []));
  const selectedEmployeeCampaignId = employeeCampaignId || employeeCampaignIds[0] || '';
  const employeeProgress = useQuery({ queryKey: ['calling-progress', selectedEmployeeCampaignId], queryFn: async () => (await api.get(`/calling/campaigns/${selectedEmployeeCampaignId}/progress/me`)).data.data as { pausedAt: string | null; lastResumedAt: string | null }, enabled: canQueue && Boolean(selectedEmployeeCampaignId) });
  const [selectedHistoryId, setSelectedHistoryId] = useState(() => sessionStorage.getItem('calling:selected-history') ?? '');
  const history = useQuery({ queryKey: ['calling-attempt-history', selectedHistoryId], queryFn: async () => (await api.get(`/calling/campaign-customers/${selectedHistoryId}/attempts`)).data.data as Array<Attempt & { campaignCustomerId: string; assignmentId: string; connectionResult: string | null; interestStatus: string | null; callbackAt: string | null; remarks: string | null; employee?: { firstName: string; lastName: string | null } }>, enabled: Boolean(selectedHistoryId) && can('calling.history.view') });
  const [employeeId, setEmployeeId] = useState('');
  const [selectedCustomer, setSelectedCustomer] = useState('');
  const [reason, setReason] = useState('');
  const [customerFilter, setCustomerFilter] = useState<'all' | 'assigned' | 'unassigned'>('all');
  const [customerSearch, setCustomerSearch] = useState('');
  const [selectedCustomerIds, setSelectedCustomerIds] = useState<string[]>([]);
  const [bulkAssignmentProgress, setBulkAssignmentProgress] = useState<{ total: number; processed: number; succeeded: number; failed: number; pending: number; retryIds: string[] } | null>(null);
  const [rowRangeInput, setRowRangeInput] = useState('');
  const [rowRangeError, setRowRangeError] = useState('');
  const [assignmentHistoryCustomerId, setAssignmentHistoryCustomerId] = useState('');
  const [campaignEditor, setCampaignEditor] = useState<Campaign | null | false>(false);
  const [campaignFormError, setCampaignFormError] = useState('');
  const [campaignBusy, setCampaignBusy] = useState(false);
  const [selectedTeamIds, setSelectedTeamIds] = useState<string[]>([]);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importIdempotencyKey, setImportIdempotencyKey] = useState('');
  const [importBatchId, setImportBatchId] = useState('');
  const [importHeaders, setImportHeaders] = useState<string[]>([]);
  const [importMapping, setImportMapping] = useState<Record<string, string>>({});
  const [importReuseExisting, setImportReuseExisting] = useState(true);
  const [excludedRows, setExcludedRows] = useState<number[]>([]);
  const [importPreview, setImportPreview] = useState<{ batch: ImportBatch; rows: ImportPreviewRow[]; summary: Record<string, number> } | null>(null);
  const [importError, setImportError] = useState('');
  const [importNotice, setImportNotice] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const [activeAttemptsByAssignment, setActiveAttemptsByAssignment] = useState<Record<string, Attempt>>({});
  const [hiddenAttemptIds, setHiddenAttemptIds] = useState<string[]>([]);
  const [startingAssignmentIds, setStartingAssignmentIds] = useState<Set<string>>(() => new Set());
  const [savingAttemptIds, setSavingAttemptIds] = useState<Set<string>>(() => new Set());
  const startingAssignmentIdsRef = useRef(new Set<string>());
  const savingAttemptIdsRef = useRef(new Set<string>());
  const [callResultsByAttempt, setCallResultsByAttempt] = useState<Record<string, { connectionResult: string; interestStatus: string; callbackAt: string; remarks: string }>>({});
  const [workflowError, setWorkflowError] = useState('');
  const [workflowMessage, setWorkflowMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [nextQueueAssignmentId, setNextQueueAssignmentId] = useState('');
  const [dashboardTab, setDashboardTab] = useState<'overview' | 'import' | 'assign' | 'employee' | 'history'>('overview');
  const activeEmployeeId = assignmentEmployees.some(employee => employee.id === employeeId) ? employeeId : assignmentEmployees[0]?.id ?? '';
  const campaignCustomers = useMemo(() => customers.data ?? [], [customers.data]);
  const filteredCustomers = useMemo(() => campaignCustomers.filter(row => {
    const assignmentMatches = customerFilter === 'all' || (customerFilter === 'assigned' ? Boolean(row.activeAssignment) : !row.activeAssignment);
    const term = customerSearch.trim().toLowerCase();
    return assignmentMatches && (!term || `${row.customer.fullName} ${row.customer.mobile}`.toLowerCase().includes(term));
  }), [campaignCustomers, customerFilter, customerSearch]);
  const eligibleCampaignCustomerIds = useMemo(() => new Set(selectableCallingCustomerIds(campaignCustomers)), [campaignCustomers]);
  const selectableCustomerIds = useMemo(() => selectableCallingCustomerIds(filteredCustomers), [filteredCustomers]);
  const selectedEligibleCount = selectedCustomerIds.filter(id => eligibleCampaignCustomerIds.has(id)).length;
  const currentCampaign = campaigns.data?.find(campaign => campaign.id === selectedCampaignId);
  const visibleReportRows = (report.data ?? []).filter(row => !selectedCampaignId || row.campaignCode === currentCampaign?.code);
  const selectedHistoryCustomer = campaignCustomers.find(row => row.campaignCustomerId === assignmentHistoryCustomerId);
  const employeeQueue = (queue.data ?? []).filter(item => !selectedEmployeeCampaignId || item.campaign.id === selectedEmployeeCampaignId);
  const visibleActiveAttempts = employeeQueue.flatMap(item => {
    const attempt = activeAttemptsByAssignment[item.assignmentId] ?? item.activeAttempt ?? null;
    if (!attempt || hiddenAttemptIds.includes(attempt.id)) return [];
    const exactAttempt = { ...attempt, customer: { ...item.customer }, campaign: { ...item.campaign } };
    return isAttemptForQueueItem(exactAttempt, item) ? [{ item, attempt: exactAttempt }] : [];
  });
  const activeAssignmentIds = new Set(visibleActiveAttempts.map(({ item }) => item.assignmentId));
  const callableQueue = callableCallingQueue(employeeQueue, startingAssignmentIds, activeAssignmentIds);
  const nextQueueItem = callableQueue.find(item => item.assignmentId === nextQueueAssignmentId) ?? callableQueue[0];
  useEffect(() => {
    setActiveAttemptsByAssignment(previous => {
      const next: Record<string, Attempt> = {};
      for (const item of employeeQueue) {
        const attempt = item.activeAttempt ?? previous[item.assignmentId];
        if (!attempt || hiddenAttemptIds.includes(attempt.id)) continue;
        const exactAttempt = { ...attempt, customer: { ...item.customer }, campaign: { ...item.campaign } };
        if (isAttemptForQueueItem(exactAttempt, item)) next[item.assignmentId] = exactAttempt;
      }
      const unchanged = Object.keys(next).length === Object.keys(previous).length
        && Object.entries(next).every(([assignmentId, attempt]) => previous[assignmentId]?.id === attempt.id);
      return unchanged ? previous : next;
    });
  }, [queue.data, selectedEmployeeCampaignId, hiddenAttemptIds]);
  const employeeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of campaignCustomers) if (row.activeAssignment) counts.set(row.activeAssignment.employeeId, (counts.get(row.activeAssignment.employeeId) ?? 0) + 1);
    return counts;
  }, [campaignCustomers]);
  const kpiImported = campaignDetails.data?.totalCustomers ?? 0;
  const kpiAssigned = campaignDetails.data?.assignedCustomers ?? 0;
  const kpiCalls = canReport
    ? report.data?.filter(row => row.campaignCode === currentCampaign?.code).reduce((sum, row) => sum + row.attempts, 0) ?? campaignDetails.data?.calledCustomers ?? 0
    : campaignDetails.data?.calledCustomers ?? 0;
  const kpiInterested = campaignDetails.data?.interestedCustomers ?? 0;

  async function reloadManagement() { await Promise.all([customers.refetch(), report.refetch(), callbacks.refetch()]); }
  async function openCampaignEditor(campaign?: Campaign) {
    setCampaignFormError('');
    if (campaign) {
      setCampaignEditor(campaign);
      try {
        const details = (await api.get(`/calling/campaigns/${campaign.id}`)).data.data as Campaign;
        setCampaignEditor(details); setSelectedTeamIds(details.teams?.map(team => team.id) ?? []);
      } catch (error) { setCampaignFormError(messageOf(error)); }
    } else { setCampaignEditor(null); setSelectedTeamIds([]); }
  }
  async function saveCampaign(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const isEditing = Boolean(campaignEditor);
    const scopeType = String(form.get('scopeType') || 'ORGANIZATION');
    const payload = { code: String(form.get('code')).trim(), name: String(form.get('name')).trim(), loanType: String(form.get('loanType')).trim(), description: String(form.get('description') || '').trim() || null, startsOn: String(form.get('startsOn') || '') || null, endsOn: String(form.get('endsOn') || '') || null, scopeType, ...(scopeType === 'TEAMS' ? { teamIds: selectedTeamIds } : {}) };
    setCampaignBusy(true); setCampaignFormError('');
    try {
      const saved = isEditing
        ? (await api.put(`/calling/campaigns/${(campaignEditor as Campaign).id}`, payload)).data.data as Campaign
        : (await api.post('/calling/campaigns', payload)).data.data as Campaign;
      setCampaignEditor(false);
      if (!isEditing) { selectCampaign(saved.id); setWorkflowMessage('Campaign created and selected. Your upload area is ready below.'); }
      else setCampaignId(saved.id);
      await campaigns.refetch();
      if (isEditing) await campaignDetails.refetch();
      if (!isEditing && can('calling.import')) window.requestAnimationFrame(() => document.getElementById('calling-import')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } catch (error) { setCampaignFormError(messageOf(error)); } finally { setCampaignBusy(false); }
  }
  async function changeCampaignStatus(nextStatus: string) {
    if (!selectedCampaignId) return;
    setCampaignBusy(true); setCampaignFormError('');
    try { await api.patch(`/calling/campaigns/${selectedCampaignId}/status`, { status: nextStatus }); await Promise.all([campaigns.refetch(), campaignDetails.refetch()]); }
    catch (error) { setCampaignFormError(messageOf(error)); } finally { setCampaignBusy(false); }
  }
  async function saveCampaignTeams() {
    if (!selectedCampaignId) return;
    setCampaignBusy(true); setCampaignFormError('');
    try { await api.put(`/calling/campaigns/${selectedCampaignId}/teams`, { teamIds: selectedTeamIds }); await Promise.all([campaigns.refetch(), campaignDetails.refetch()]); }
    catch (error) { setCampaignFormError(messageOf(error)); } finally { setCampaignBusy(false); }
  }
  async function uploadCallingImport() {
    if (!importFile || !selectedCampaignId) return;
    if (importFile.size === 0) {
      setImportError('The selected file is empty. Choose a non-empty .xlsx or .csv file.');
      return;
    }
    if (importFile.size > 5 * 1024 * 1024) {
      setImportError('Import file exceeds the 5 MB size limit. Choose a smaller .xlsx or .csv file.');
      return;
    }
    setImportBusy(true); setImportError(''); setImportNotice(''); setImportPreview(null);
    let stage: CallingImportStage = 'upload';
    try {
      const idempotencyKey = importIdempotencyKey || crypto.randomUUID();
      setImportIdempotencyKey(idempotencyKey);
      const body = new FormData(); body.append('file', importFile); body.append('campaignId', selectedCampaignId); body.append('idempotencyKey', idempotencyKey);
      // Let the browser set multipart Content-Type with its generated boundary.
      // A manual header can omit the boundary and make Multer receive an empty
      // or malformed upload.
      const response = await api.post('/calling/imports', body, { headers: { 'Content-Type': undefined } });
      const result = response.data.data as { batch: ImportBatch; headers: { headers: string[]; supportedFields: string[] }; retry?: boolean };
      setImportBatchId(result.batch.id); setImportHeaders(result.headers.headers);
      const mapping = suggestCallingImportMapping(result.headers.headers);
      setImportMapping(mapping); await importBatches.refetch();
      if (result.retry) {
        await loadImportBatch(result.batch.id);
        const status = result.batch.status.toUpperCase();
        setImportNotice(status === 'COMPLETED'
          ? 'This file was already committed. Its existing import history was reopened; no duplicate batch was created.'
          : status === 'READY'
            ? 'This file already has a validated batch. Its preview was reopened; review it before committing.'
            : 'This file was already uploaded. Its existing batch was reopened; confirm the mapping and validate it to continue.');
        return;
      }
      stage = 'validation preview';
      const previewResponse = await api.post(`/calling/campaigns/${selectedCampaignId}/imports/${result.batch.id}/preview`, { mapping, reuseExisting: importReuseExisting, excludedRowNumbers: [] });
      setImportPreview(previewResponse.data.data as { batch: ImportBatch; rows: ImportPreviewRow[]; summary: Record<string, number> });
      await importBatches.refetch();
    } catch (error) { setImportError(callingImportFailureMessage(error, stage)); } finally { setImportBusy(false); }
  }
  async function loadImportBatch(batchId: string) {
    if (!selectedCampaignId) return;
    setImportBusy(true); setImportError(''); setImportBatchId(batchId);
    setImportFile(null); setImportHeaders([]); setImportMapping({}); setExcludedRows([]); setImportNotice(''); setImportPreview(null); setImportError('');
    try {
      const response = await api.get(`/calling/campaigns/${selectedCampaignId}/imports/${batchId}`);
      const details = response.data.data as { batch: ImportBatch; headers?: string[]; columnMapping?: Record<string, string> | null; payloadAvailable?: boolean; rows: ImportPreviewRow[] };
      const batch = details.batch;
      setImportHeaders(details.headers ?? []);
      setImportMapping(sanitizeCallingImportMapping(details.columnMapping ?? suggestCallingImportMapping(details.headers ?? [])));
      if (batch.status === 'READY' && details.payloadAvailable) {
        setImportPreview({ batch, rows: details.rows, summary: { totalRows: batch.totalRows, validRows: batch.validRows, duplicateRows: batch.duplicateRows, invalidRows: batch.invalidRows, matchedRows: batch.matchedRows, newRows: batch.newRows, importedRows: batch.importedRows, reusedRows: batch.reusedRows, skippedRows: batch.skippedRows, failedRows: batch.failedRows } });
      } else if (batch.status === 'UPLOADED' && details.payloadAvailable) {
        setImportNotice('This batch is uploaded but has not been validated yet. Confirm the column mapping, then run Validate preview.');
      } else if (!details.payloadAvailable && batch.status === 'COMPLETED') {
        setImportNotice('Import completed. Source spreadsheet values were purged after commit; the history summary is retained.');
      }
    } catch (error) { setImportError(callingImportFailureMessage(error, 'import history')); } finally { setImportBusy(false); }
  }
  async function previewImport() {
    if (!selectedCampaignId || !importBatchId) return;
    setImportBusy(true); setImportError('');
    try {
      const cleanMapping = sanitizeCallingImportMapping(importMapping);
      setImportMapping(cleanMapping);
      const response = await api.post(`/calling/campaigns/${selectedCampaignId}/imports/${importBatchId}/preview`, { mapping: cleanMapping, reuseExisting: importReuseExisting, excludedRowNumbers: excludedRows });
      setImportPreview(response.data.data as { batch: ImportBatch; rows: ImportPreviewRow[]; summary: Record<string, number> }); setImportNotice(''); await importBatches.refetch();
    } catch (error) { setImportError(callingImportFailureMessage(error, 'validation preview')); } finally { setImportBusy(false); }
  }
  async function commitImport() {
    if (!selectedCampaignId || !importBatchId || importPreview?.batch.status !== 'READY') return;
    if ((importPreview.summary.validRows ?? 0) < 1) { setImportError('There are no valid rows to import. Correct the required customer fields and validate again.'); return; }
    if (!window.confirm(`Commit ${importPreview.summary.validRows ?? importPreview.batch.validRows} validated rows to ${currentCampaign?.name ?? 'this campaign'}?`)) return;
    setImportBusy(true); setImportError('');
    try {
      await api.post(`/calling/campaigns/${selectedCampaignId}/imports/${importBatchId}/commit`);
    } catch (error) {
      setImportError(callingImportFailureMessage(error, 'commit'));
      setImportBusy(false);
      return;
    }

    // The commit endpoint is transactional and idempotent. Keep its outcome
    // separate from follow-up query refreshes so a dashboard refresh failure
    // cannot tell the user that a successful commit failed (or encourage an
    // unsafe second import). Reload the batch independently for its final status.
    setImportNotice('Import committed. Refreshing the campaign and import history…');
    try {
      await Promise.all([
        importBatches.refetch({ throwOnError: true }),
        customers.refetch({ throwOnError: true }),
        campaigns.refetch({ throwOnError: true }),
      ]);
      await loadImportBatch(importBatchId);
      setImportNotice('Import committed successfully. The batch history has been refreshed.');
    } catch {
      setImportError('Import committed successfully, but the dashboard could not refresh. Use Refresh or reopen this batch from Import history.');
    } finally { setImportBusy(false); }
  }
  async function assignOrReassign(row: CampaignCustomer) {
    if (!selectedCampaignId || !assignmentEmployees.some(employee => employee.id === activeEmployeeId)) { setWorkflowError('Select an active employee in this campaign before assigning.'); return; }
    if (row.activeAssignment && !hasValidReassignmentReason(reason)) { setWorkflowError('Enter a reassignment reason with at least 2 characters.'); return; }
    setBusy(true); setWorkflowError(''); setWorkflowMessage('');
    try {
      if (row.activeAssignment) await api.post(`/calling/assignments/${row.activeAssignment.id}/reassign`, { employeeId: activeEmployeeId, reason: reason.trim() });
      else await api.post(`/calling/campaigns/${selectedCampaignId}/assignments`, { campaignCustomerIds: [row.campaignCustomerId], employeeId: activeEmployeeId, ...(reason.trim() ? { reason: reason.trim() } : {}) });
      setWorkflowMessage(row.activeAssignment ? 'Assignment updated.' : 'Customer assigned.'); await reloadManagement();
    } catch (error) { setWorkflowError(messageOf(error)); } finally { setBusy(false); }
  }
  function selectRowsByRange() {
    const result = selectCallingRowsByRange(rowRangeInput, filteredCustomers, selectedCustomerIds);
    if (!result.ok) { setRowRangeError(result.error ?? 'The requested rows could not be selected.'); return; }
    setSelectedCustomerIds(result.selectedIds); setRowRangeError('');
  }
  async function assignSelectedCustomers() {
    if (!selectedCampaignId || !selectedCustomerIds.length) return;
    if (!assignmentEmployees.some(employee => employee.id === activeEmployeeId)) { setWorkflowError('Select an active employee in this campaign before assigning.'); return; }
    const campaignCustomerIds = selectedCustomerIds.filter(id => eligibleCampaignCustomerIds.has(id));
    if (campaignCustomerIds.length !== selectedCustomerIds.length) { setWorkflowError('The selection changed or includes an assigned/completed customer. Refresh the list and select only unassigned customers.'); await customers.refetch(); return; }
    const employeeName = assignmentEmployees.find(employee => employee.id === activeEmployeeId)?.fullName ?? 'the selected employee';
    if (!window.confirm(`Assign ${campaignCustomerIds.length} customer(s) to ${employeeName}?`)) return;
    setBusy(true); setWorkflowError(''); setWorkflowMessage('');
    let processed = 0;
    let succeeded = 0;
    let retryIds: string[] = [];
    const chunks = chunkCallingAssignmentIds(campaignCustomerIds);
    setBulkAssignmentProgress({ total: campaignCustomerIds.length, processed: 0, succeeded: 0, failed: 0, pending: campaignCustomerIds.length, retryIds: campaignCustomerIds });
    try {
      for (const chunk of chunks) {
        try {
          const response = await api.post(`/calling/campaigns/${selectedCampaignId}/assignments`, { campaignCustomerIds: chunk, employeeId: activeEmployeeId, ...(reason.trim() ? { reason: reason.trim() } : {}) });
          const assignments = response.data?.data;
          if (!Array.isArray(assignments) || assignments.length !== chunk.length) throw new Error('The server did not confirm every customer in this assignment batch.');
          succeeded += assignments.length;
          processed += chunk.length;
          setSelectedCustomerIds(ids => ids.filter(id => !chunk.includes(id)));
          setBulkAssignmentProgress({ total: campaignCustomerIds.length, processed, succeeded, failed: 0, pending: campaignCustomerIds.length - processed, retryIds: campaignCustomerIds.slice(processed) });
        } catch (error) {
          // A lost response can happen after a transaction committed. Re-read
          // the queue and count only customers whose new owner is confirmed.
          let confirmedIds = new Set<string>();
          try {
            const refreshed = await customers.refetch({ throwOnError: true });
            confirmedIds = new Set((refreshed.data ?? []).filter(row => chunk.includes(row.campaignCustomerId) && row.activeAssignment?.employeeId === activeEmployeeId).map(row => row.campaignCustomerId));
          } catch { /* leave the outcome unconfirmed and selected for safe retry */ }
          succeeded += confirmedIds.size;
          processed += chunk.length;
          const failedIds = chunk.filter(id => !confirmedIds.has(id));
          retryIds = [...failedIds, ...campaignCustomerIds.slice(processed)];
          setSelectedCustomerIds(retryIds);
          const failed = failedIds.length;
          setBulkAssignmentProgress({ total: campaignCustomerIds.length, processed, succeeded, failed, pending: campaignCustomerIds.length - processed, retryIds });
          setWorkflowError(`${callingAssignmentFailureMessage(error)} Processed ${processed} of ${campaignCustomerIds.length}: ${succeeded} confirmed successful, ${failed} failed or unconfirmed, ${campaignCustomerIds.length - processed} not attempted. The failed and remaining customers are still selected for retry after refresh.`);
          break;
        }
      }
      if (!retryIds.length) {
        setWorkflowError('');
        setWorkflowMessage(`${succeeded} customers confirmed assigned successfully in ${chunks.length} transaction batch(es).`);
        setSelectedCustomerIds([]); setRowRangeInput(''); setRowRangeError('');
      }
      await reloadManagement();
    } catch (error) {
      setWorkflowError(current => current ? `${current} The customer list could not refresh; refresh it before retrying.` : `${campaignCustomerIds.length} customers were assigned successfully, but the customer list could not refresh. Refresh before continuing.`);
    } finally { setBusy(false); }
  }
  function selectImportFile(file?: File | null) {
    if (!file) return;
    setImportFile(file); setImportIdempotencyKey(crypto.randomUUID()); setImportBatchId(''); setImportPreview(null); setImportHeaders([]); setExcludedRows([]); setImportError(''); setImportNotice('');
  }
  function selectCampaign(id: string) {
    setCampaignId(id); setEmployeeId(''); setReason(''); setWorkflowError(''); setWorkflowMessage(''); setImportFile(null); setImportIdempotencyKey(''); setImportBatchId(''); setImportHeaders([]); setImportMapping({}); setImportPreview(null); setExcludedRows([]); setImportError(''); setSelectedCustomerIds([]);
  }
  function selectCallHistory(campaignCustomerId: string) {
    if (campaignCustomerId) sessionStorage.setItem('calling:selected-history', campaignCustomerId); else sessionStorage.removeItem('calling:selected-history');
    setSelectedHistoryId(campaignCustomerId);
  }
  function updateAttemptResult(attemptId: string, field: 'connectionResult' | 'interestStatus' | 'callbackAt' | 'remarks', value: string) {
    setCallResultsByAttempt(previous => ({
      ...previous,
      [attemptId]: { ...{ connectionResult: 'CONNECTED', interestStatus: 'INTERESTED', callbackAt: '', remarks: '' }, ...previous[attemptId], [field]: value },
    }));
  }
  async function startCall(item: QueueItem) {
    if (startingAssignmentIdsRef.current.has(item.assignmentId) || activeAttemptsByAssignment[item.assignmentId] || item.activeAttempt) return;
    startingAssignmentIdsRef.current.add(item.assignmentId);
    setStartingAssignmentIds(new Set(startingAssignmentIdsRef.current)); setWorkflowError(''); setWorkflowMessage('');
    try {
      const storageKey = 'calling:attempt:' + item.assignmentId;
      const submissionKey = sessionStorage.getItem(storageKey) || crypto.randomUUID();
      sessionStorage.setItem(storageKey, submissionKey);
      const response = await api.post('/calling/assignments/' + item.assignmentId + '/attempts', { submissionKey });
      const data = response.data.data as Attempt;
      if (!isAttemptForQueueItem(data, item)) throw new Error('The server returned a call attempt for a different customer. No dialer was opened.');
      if (data.resultSavedAt) { sessionStorage.removeItem(storageKey); await queue.refetch(); setWorkflowMessage('That call attempt was already completed. Refresh the queue before calling this customer again.'); return; }
      const attempt = { ...data, customer: { ...item.customer }, campaign: { ...item.campaign } };
      setActiveAttemptsByAssignment(previous => ({ ...previous, [item.assignmentId]: attempt }));
      setHiddenAttemptIds(ids => ids.filter(id => id !== attempt.id));
      setCallResultsByAttempt(previous => ({ ...previous, [attempt.id]: previous[attempt.id] ?? { connectionResult: 'CONNECTED', interestStatus: 'INTERESTED', callbackAt: '', remarks: '' } }));
      selectCallHistory(item.campaignCustomerId);
      await queue.refetch();
      setWorkflowMessage(data.alreadyStarted
        ? 'This call is already in progress. Use the phone dialer link in the outcome form below.'
        : 'Call attempt started. Use the phone dialer link in the outcome form below when you are ready to call.');
    } catch (error) { setWorkflowError(messageOf(error)); }
    finally { startingAssignmentIdsRef.current.delete(item.assignmentId); setStartingAssignmentIds(new Set(startingAssignmentIdsRef.current)); }
  }
  async function saveOutcome(event: React.FormEvent<HTMLFormElement>, item: QueueItem, attempt: Attempt) {
    event.preventDefault();
    if (!isAttemptForQueueItem(attempt, item)) { setWorkflowError('This call outcome does not match the selected customer. Refresh the queue and try again.'); return; }
    if (savingAttemptIdsRef.current.has(attempt.id)) return;
    savingAttemptIdsRef.current.add(attempt.id); setSavingAttemptIds(new Set(savingAttemptIdsRef.current)); setWorkflowError(''); setWorkflowMessage('');
    try {
      const outcome = callResultsByAttempt[attempt.id] ?? { connectionResult: 'CONNECTED', interestStatus: 'INTERESTED', callbackAt: '', remarks: '' };
      await api.patch('/calling/attempts/' + attempt.id + '/result', { connectionResult: outcome.connectionResult, interestStatus: outcome.interestStatus, ...(outcome.interestStatus === 'CALLBACK_REQUIRED' ? { callbackAt: new Date(outcome.callbackAt).toISOString() } : {}), ...(outcome.remarks.trim() ? { remarks: outcome.remarks.trim() } : {}) });
      sessionStorage.removeItem('calling:attempt:' + item.assignmentId);
      setActiveAttemptsByAssignment(previous => { const next = { ...previous }; delete next[item.assignmentId]; return next; });
      setHiddenAttemptIds(ids => ids.includes(attempt.id) ? ids : [...ids, attempt.id]);
      setCallResultsByAttempt(previous => { const next = { ...previous }; delete next[attempt.id]; return next; });
      setWorkflowMessage('Call outcome saved. This call history entry is immutable.'); selectCallHistory(item.campaignCustomerId);
      const refreshFailed = await refreshCallingViews({ queue: () => queue.refetch(), callbacks: () => callbacks.refetch(), report: () => report.refetch() }, canReport);
      const historyRefresh = await history.refetch();
      const eligible = employeeQueue.filter(row => row.assignmentId !== item.assignmentId && !row.activeAttempt);
      setNextQueueAssignmentId(eligible[0]?.assignmentId ?? '');
      if (refreshFailed || historyRefresh.isError) setWorkflowMessage('Call outcome saved. Some dashboard data could not refresh; reload the page to update it.');
    } catch (error) { setWorkflowError(messageOf(error)); }
    finally { savingAttemptIdsRef.current.delete(attempt.id); setSavingAttemptIds(new Set(savingAttemptIdsRef.current)); }
  }
  function renderCallOutcomeForm(item: QueueItem, attempt: Attempt) {
    const outcome = callResultsByAttempt[attempt.id] ?? { connectionResult: 'CONNECTED', interestStatus: 'INTERESTED', callbackAt: '', remarks: '' };
    return <form key={attempt.id} onSubmit={event => void saveOutcome(event, item, attempt)} className="space-y-3 rounded-lg bg-slate-50 p-4"><h3 className="font-semibold">Call outcome - {item.customer.fullName}</h3><p className="text-sm font-medium text-slate-700">Phone number: {item.customer.mobile}</p><a className="inline-flex min-h-10 items-center rounded-lg border border-emerald-700 px-4 py-2 font-semibold text-emerald-800" href={'tel:' + item.customer.mobile}>Open phone dialer</a><p className="text-xs text-slate-500">Your device opens its dialer; place the call from the phone.</p><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Connection<select className={input + ' mt-1 w-full'} value={outcome.connectionResult} onChange={event => updateAttemptResult(attempt.id, 'connectionResult', event.target.value)}><option value="CONNECTED">Connected</option><option value="NOT_CONNECTED">Not connected</option><option value="WRONG_NUMBER">Wrong number</option><option value="NOT_REACHABLE">Not reachable</option></select></label><label className="text-sm">Outcome<select className={input + ' mt-1 w-full'} value={outcome.interestStatus} onChange={event => updateAttemptResult(attempt.id, 'interestStatus', event.target.value)}><option value="INTERESTED">Interested</option><option value="NOT_INTERESTED">Not interested</option><option value="CALLBACK_REQUIRED">Callback required</option><option value="NOT_QUALIFIED">Not qualified</option><option value="DOCUMENTS_PENDING">Documents pending</option><option value="QUALIFIED">Qualified</option></select></label></div>{outcome.interestStatus === 'CALLBACK_REQUIRED' && <label className="block text-sm">Callback time<input required type="datetime-local" className={input + ' mt-1 block w-full'} value={outcome.callbackAt} onChange={event => updateAttemptResult(attempt.id, 'callbackAt', event.target.value)}/></label>}<label className="block text-sm">Remarks <span className="text-slate-500">(encrypted when saved)</span><textarea maxLength={2000} className="mt-1 block min-h-20 w-full rounded-lg border border-slate-300 p-3" value={outcome.remarks} onChange={event => updateAttemptResult(attempt.id, 'remarks', event.target.value)}/></label><button className={btn} disabled={savingAttemptIds.has(attempt.id)}>{savingAttemptIds.has(attempt.id) ? 'Saving...' : 'Save outcome'}</button></form>;
  }
  async function togglePause() {
    if (!selectedEmployeeCampaignId) return;
    setBusy(true); setWorkflowError('');
    try { const action = employeeProgress.data?.pausedAt ? 'resume' : 'pause'; await api.post(`/calling/campaigns/${selectedEmployeeCampaignId}/progress/me/${action}`); await employeeProgress.refetch(); }
    catch (error) { setWorkflowError(messageOf(error)); } finally { setBusy(false); }
  }
  async function exportReport() {
    try {
      const response = await api.get('/calling/reports/performance.xlsx', { responseType: 'blob' });
      const url = URL.createObjectURL(response.data); const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'calling-performance.xlsx'; anchor.click(); URL.revokeObjectURL(url);
    } catch (error) { setWorkflowError(messageOf(error)); }
  }

  function jumpToTab(tab: typeof dashboardTab) {
    setDashboardTab(tab);
    document.getElementById(`calling-${tab}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return <section className="mx-auto w-full max-w-none space-y-6 xl:space-y-8">
    <header className="relative isolate overflow-hidden rounded-3xl bg-gradient-to-r from-[#10263f] via-[#163d50] to-emerald-800 px-5 py-6 text-white shadow-lg sm:px-8 sm:py-8"><div aria-hidden="true" className="absolute -right-8 -top-16 -z-10 h-64 w-64 rounded-full border-[28px] border-white/5"/><div className="flex flex-col justify-between gap-6 xl:flex-row xl:items-end"><div className="max-w-2xl"><p className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold uppercase tracking-[.18em] text-emerald-100"><span className="h-2 w-2 rounded-full bg-emerald-300"/> Kuvik CRM · Calling</p><h1 className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl">Calling Dashboard</h1><p className="mt-2 text-sm text-slate-200 sm:text-base">Campaign activity, customer assignments and your next conversation.</p></div><div className="flex w-full flex-col gap-3 sm:flex-row xl:w-auto xl:items-end">{(canAssign || canReport) && <label className="min-w-0 text-xs font-semibold text-emerald-50 sm:min-w-64">Active campaign<select className="mt-1.5 block w-full rounded-xl border border-white/20 bg-white px-3 py-2.5 text-sm font-medium text-slate-900 outline-none focus:ring-2 focus:ring-emerald-300" value={selectedCampaignId} onChange={event => selectCampaign(event.target.value)}><option value="">Select campaign</option>{campaigns.data?.map(campaign => <option key={campaign.id} value={campaign.id}>{campaign.code} · {campaign.name}</option>)}</select></label>}{can('calling.campaigns.manage') && <button className="inline-flex min-h-11 items-center justify-center rounded-xl border border-white/30 bg-white/10 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-white/20" onClick={() => void openCampaignEditor()}>+ Create Campaign</button>}</div></div></header>
    {(workflowError || workflowMessage || campaignFormError) && <p role={workflowError || campaignFormError ? 'alert' : 'status'} className={`rounded-lg p-3 text-sm ${(workflowError || campaignFormError) ? 'bg-rose-50 text-rose-800' : 'bg-emerald-50 text-emerald-800'}`}>{workflowError || campaignFormError || workflowMessage}</p>}

    <nav aria-label="Calling dashboard sections" className="sticky top-16 z-10 flex gap-2 overflow-x-auto rounded-xl border border-slate-200 bg-white p-2">{([['overview','Overview'],['import','Excel Import'],['assign','Assignment'],['employee','My Calling'],['history','Calling History']] as const).filter(([tab]) => tab === 'overview' || tab === 'history' || tab === 'employee' && canQueue || tab === 'assign' && canAssign || tab === 'import' && can('calling.import')).map(([tab,label]) => <button key={tab} onClick={() => jumpToTab(tab)} aria-current={dashboardTab === tab ? 'page' : undefined} className={`whitespace-nowrap rounded-lg px-4 py-2 text-sm font-medium ${dashboardTab === tab ? 'bg-emerald-700 text-white' : 'text-slate-600 hover:bg-emerald-50 hover:text-emerald-900'}`}>{label}</button>)}</nav>

    {(canAssign || canReport || canQueue) && <section id="calling-overview" className="scroll-mt-36 space-y-5"><div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.16em] text-emerald-700">Campaign snapshot</p><h2 className="mt-1 text-2xl font-bold text-slate-900">Calling Performance Overview</h2><p className="mt-1 text-sm text-slate-500">{campaigns.data?.length ?? 0} campaigns in your authorized scope</p></div></div>
      {currentCampaign && <><div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">{[['↓', 'Total Imported', kpiImported, 'bg-sky-50 text-sky-700'], ['◎', 'Assigned', kpiAssigned, 'bg-emerald-50 text-emerald-700'], ['◷', 'Calls Recorded', kpiCalls, 'bg-violet-50 text-violet-700'], ['♡', 'Interested', kpiInterested, 'bg-amber-50 text-amber-700']].map(([icon, label, value, tone]) => <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:-translate-y-0.5 hover:shadow-md" key={String(label)}><div className="flex items-center justify-between gap-3"><p className="text-sm font-medium text-slate-500">{label}</p><span className={`grid h-11 w-11 place-items-center rounded-2xl text-xl font-bold ${tone}`}>{icon}</span></div><p className="mt-3 text-3xl font-bold tracking-tight text-slate-900">{value ?? '—'}</p></article>)}</div>
      <article className={box}><div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-xl font-semibold">{currentCampaign.name}</h3><p className="mt-1 text-sm text-slate-500">{currentCampaign.code} · {currentCampaign.loanType} · <span className="rounded-full bg-emerald-50 px-2 py-1 font-medium text-emerald-800">{currentCampaign.status}</span></p></div>{can('calling.campaigns.manage') && <div className="flex flex-wrap gap-2"><button className={`${input} font-medium`} onClick={() => void openCampaignEditor(campaignDetails.data ?? currentCampaign)}>Edit campaign</button>{currentCampaign.status === 'DRAFT' && <button className={btn} disabled={campaignBusy} onClick={() => void changeCampaignStatus('ACTIVE')}>Activate</button>}{currentCampaign.status === 'ACTIVE' && <button className={`${input} font-medium`} disabled={campaignBusy} onClick={() => void changeCampaignStatus('PAUSED')}>Pause campaign</button>}{currentCampaign.status === 'PAUSED' && <button className={btn} disabled={campaignBusy} onClick={() => void changeCampaignStatus('ACTIVE')}>Resume campaign</button>}{isMasterAdmin && ['PAUSED', 'ACTIVE'].includes(currentCampaign.status) && <button className={`${input} font-medium`} disabled={campaignBusy} onClick={() => void changeCampaignStatus('COMPLETED')}>Complete</button>}</div>}</div><p className="mt-3 text-sm text-slate-600">{currentCampaign.description || 'No campaign description.'}</p><p className="mt-2 text-xs text-slate-500">{currentCampaign.startsOn || 'No start date'} → {currentCampaign.endsOn || 'No end date'} · {campaignDetails.data?.teams?.map(team => team.name).join(', ') || 'Organization scope'}</p></article></>}
    </section>}

    {campaignEditor !== false && can('calling.campaigns.manage') && <form className={`${box} space-y-5`} onSubmit={saveCampaign}><div className="flex items-start justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.16em] text-emerald-700">Campaign setup</p><h2 className="mt-1 text-xl font-semibold text-slate-900">{campaignEditor ? 'Edit campaign' : 'Create a calling campaign'}</h2><p className="mt-1 text-sm text-slate-500">Set the campaign details and team scope. After saving, the campaign is selected and its secure import area opens.</p></div><button type="button" className="rounded-lg px-3 py-2 text-sm text-slate-500 hover:bg-slate-100" onClick={() => setCampaignEditor(false)}>Close</button></div><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"><label className="text-sm font-medium text-slate-700">Campaign code<input required minLength={2} maxLength={100} pattern="[A-Za-z0-9_-]+" name="code" defaultValue={campaignEditor ? campaignEditor.code : ''} className={`${input} mt-1 w-full`}/></label><label className="text-sm font-medium text-slate-700">Campaign name<input required minLength={2} maxLength={160} name="name" defaultValue={campaignEditor ? campaignEditor.name : ''} className={`${input} mt-1 w-full`}/></label><label className="text-sm font-medium text-slate-700">Loan type<input required maxLength={80} name="loanType" defaultValue={campaignEditor ? campaignEditor.loanType : ''} className={`${input} mt-1 w-full`}/></label><label className="text-sm font-medium text-slate-700">Start date<input type="date" name="startsOn" defaultValue={campaignEditor ? campaignEditor.startsOn ?? '' : ''} className={`${input} mt-1 w-full`}/></label><label className="text-sm font-medium text-slate-700">End date<input type="date" name="endsOn" defaultValue={campaignEditor ? campaignEditor.endsOn ?? '' : ''} className={`${input} mt-1 w-full`}/></label>{isMasterAdmin && <label className="text-sm font-medium text-slate-700">Campaign scope<select name="scopeType" defaultValue={campaignEditor ? campaignEditor.scopeType ?? 'ORGANIZATION' : 'ORGANIZATION'} className={`${input} mt-1 w-full`}><option value="ORGANIZATION">Organization-wide</option><option value="TEAMS">Selected teams</option></select></label>}{!isMasterAdmin && <input type="hidden" name="scopeType" value={campaignEditor ? campaignEditor.scopeType ?? "TEAMS" : "TEAMS"}/>}<label className="text-sm font-medium text-slate-700 sm:col-span-2 xl:col-span-3">Description<textarea name="description" maxLength={5000} defaultValue={campaignEditor ? campaignEditor.description ?? '' : ''} className="mt-1 min-h-24 w-full rounded-xl border border-slate-300 p-3 outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-100"/></label></div><div><p className="mb-2 text-sm font-semibold text-slate-800">Campaign teams</p><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{teams.data?.map(team => <label className="flex items-center gap-2 rounded-xl border border-slate-200 p-3 text-sm hover:border-emerald-300" key={team.id}><input type="checkbox" checked={selectedTeamIds.includes(team.id)} onChange={event => setSelectedTeamIds(current => event.target.checked ? [...current, team.id] : current.filter(id => id !== team.id))}/>{team.name}</label>)}</div></div>{campaignFormError && <p role="alert" className="text-sm text-rose-700">{campaignFormError}</p>}<button className={btn} disabled={campaignBusy}>{campaignBusy ? 'Saving…' : campaignEditor ? 'Save campaign changes' : 'Create campaign and continue to import'}</button></form>}


    {can('calling.import') && <section id="calling-import" className={`${box} scroll-mt-36 space-y-5`}><div className="flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.16em] text-emerald-700">Secure customer intake</p><h2 className="mt-1 text-2xl font-bold text-slate-900">Excel / CSV Import</h2><p className="mt-1 text-sm text-slate-500">Upload, map columns, validate duplicates and review every row before confirmation.</p></div>{selectedCampaignId && <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-800">{currentCampaign?.name ?? 'Selected campaign'}</span>}</div>{selectedCampaignId ? <><div className="flex justify-end"><div className="text-right"><a href="/templates/calling-import-template.xlsx" download="kuvik-calling-import-template.xlsx" className="rounded-lg border border-emerald-300 px-3 py-2 text-sm font-semibold text-emerald-800 hover:bg-emerald-50">Download demo Excel template</a><p className="mt-1 text-xs text-slate-500">Sample rows are intentionally invalid; use them to check upload, mapping and validation only.</p></div></div><div onDragOver={event => { event.preventDefault(); setDropActive(true); }} onDragLeave={() => setDropActive(false)} onDrop={event => { event.preventDefault(); setDropActive(false); selectImportFile(event.dataTransfer.files?.[0]); }} className={`flex min-h-56 flex-col items-center justify-center rounded-2xl border-2 border-dashed px-5 py-8 text-center transition sm:min-h-64 ${dropActive ? 'border-emerald-600 bg-emerald-50 shadow-inner' : 'border-emerald-300 bg-gradient-to-br from-emerald-50/80 via-white to-sky-50/70 hover:border-emerald-500'}`}><span aria-hidden="true" className="grid h-16 w-16 place-items-center rounded-2xl bg-emerald-100 text-3xl text-emerald-700">⇧</span><p className="mt-4 text-lg font-bold text-slate-900">{importFile ? importFile.name : 'Drag & Drop Excel/CSV Upload'}</p><p className="mt-1 text-sm text-slate-500">Drop your .xlsx or .csv file here, or browse from your device.</p><label className="mt-4 inline-flex min-h-11 cursor-pointer items-center justify-center rounded-xl bg-[#10263f] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#173e52]">Browse File<input className="sr-only" type="file" accept=".csv,.xlsx" onChange={event => { selectImportFile(event.target.files?.[0]); event.currentTarget.value = ''; }}/></label><p className="mt-3 text-xs text-slate-500">Secure staging · up to 20,000 data rows · 5 MB file limit</p></div><div className="flex flex-col justify-between gap-3 rounded-xl bg-slate-50 p-4 sm:flex-row sm:items-center"><label className="flex items-start gap-2 text-sm text-slate-700"><input className="mt-1" type="checkbox" checked={importReuseExisting} onChange={event => setImportReuseExisting(event.target.checked)}/><span><strong>Reuse existing Customers</strong><span className="block text-xs text-slate-500">Match using the verified mobile number.</span></span></label><button className={btn} disabled={!importFile || importBusy} onClick={() => void uploadCallingImport()}>{importBusy ? 'Uploading and validating securely…' : 'Upload and continue'}</button></div>{importError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{importError}</p>}{importNotice && <p role="status" className="rounded-lg border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">{importNotice}</p>}
      {importBatchId && importHeaders.length > 0 && <div className="space-y-3 rounded-lg bg-slate-50 p-4"><h3 className="font-semibold">Column mapping · {importHeaders.length} source columns</h3><p className="text-sm text-slate-600">Customer Name and Mobile are required. Missing or invalid values will be marked on each row.</p><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{['fullName','mobile','alternateMobile','email','city','state','loanType','requiredLoanAmount','employmentType','monthlyIncome','remarks'].map(field => <label className="text-sm" key={field}>{field}<select className={`${input} mt-1 w-full`} value={importMapping[field] ?? ''} onChange={event => setImportMapping(current => updateCallingImportMapping(current, field, event.target.value))}><option value="">Not mapped</option>{importHeaders.map(header => <option value={header} key={header} disabled={isCallingSourceMappedElsewhere(field, header, importMapping)}>{header}</option>)}</select></label>)}</div><button className={btn} disabled={importBusy} onClick={() => void previewImport()}>Validate preview</button></div>}
      {importPreview && <><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{([['Valid rows', importPreview.summary.validRows ?? importPreview.rows.filter(row => ['VALID','MATCHED'].includes(row.status)).length, 'border-emerald-100 bg-emerald-50 text-emerald-800'], ['Duplicate rows', importPreview.summary.duplicateRows ?? importPreview.rows.filter(row => row.status === 'DUPLICATE').length, 'border-amber-100 bg-amber-50 text-amber-800'], ['Invalid rows', importPreview.summary.invalidRows ?? importPreview.rows.filter(row => row.status === 'INVALID').length, 'border-rose-100 bg-rose-50 text-rose-800'], ['Existing Customers', importPreview.summary.matchedRows ?? importPreview.rows.filter(row => row.existingCustomerId || row.status === 'MATCHED').length, 'border-sky-100 bg-sky-50 text-sky-800']] as const).map(([label, value, tone]) => <article className={`rounded-xl border p-4 ${tone}`} key={label}><span className="block text-xs font-semibold uppercase tracking-wide opacity-75">{label}</span><strong className="mt-1 block text-2xl">{value}</strong></article>)}</div><div className="max-h-[32rem] overflow-auto rounded-xl border border-slate-200"><table className="w-full min-w-[780px] text-left text-sm"><thead className="sticky top-0 bg-slate-50"><tr><th className="p-3">Use</th><th className="p-3">Row</th><th className="p-3">Status</th><th className="p-3">Name</th><th className="p-3">Mobile</th><th className="p-3">Validation</th></tr></thead><tbody>{importPreview.rows.map(row => { const statusTone = ['INVALID','FAILED'].includes(row.status) ? 'bg-rose-50 text-rose-800' : row.status === 'DUPLICATE' ? 'bg-amber-50 text-amber-800' : row.status === 'MATCHED' ? 'bg-sky-50 text-sky-800' : 'bg-emerald-50 text-emerald-800'; const statusLabel = row.status === 'MATCHED' ? 'Existing Customer' : row.status === 'VALID' ? 'Valid' : row.status; return <tr key={row.rowNumber} className="border-t border-slate-100 hover:bg-slate-50"><td className="p-3"><input aria-label={`Include row ${row.rowNumber}`} type="checkbox" checked={!excludedRows.includes(row.rowNumber)} onChange={event => setExcludedRows(items => event.target.checked ? items.filter(number => number !== row.rowNumber) : [...items, row.rowNumber])}/></td><td className="p-3">{row.rowNumber}</td><td className="p-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusTone}`}>{statusLabel}</span></td><td className="p-3">{String(row.mapped?.fullName ?? '—')}</td><td className="p-3">{String(row.mapped?.mobile ?? '—')}</td><td className="p-3">{row.errors?.map(importRowErrorLabel).join('; ') || (row.existingCustomerId ? 'Existing customer match' : 'Valid')}</td></tr>; })}</tbody></table></div>{importPreview.batch.status === 'READY' && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-100 bg-emerald-50 p-4"><div><p className="font-semibold text-emerald-950">{(importPreview.summary.validRows ?? 0) > 0 ? 'Preview is ready to commit' : 'No valid rows to commit'}</p><p className="text-sm text-emerald-800">{(importPreview.summary.validRows ?? 0) > 0 ? 'Review row selections and counts. Confirmation is required before customer records are imported.' : 'Correct the missing or invalid customer fields, then validate the preview again.'}</p></div><button className={btn} disabled={importBusy || (importPreview.summary.validRows ?? 0) < 1} onClick={() => void commitImport()}>Confirm &amp; Commit Import</button></div>}</>}
      <div className="space-y-3"><div className="flex flex-wrap items-end justify-between gap-2"><div><h3 className="font-semibold text-slate-900">Import history</h3><p className="text-xs text-slate-500">Open a batch to inspect its preview and row-level status.</p></div></div><div className="overflow-x-auto rounded-xl border border-slate-200"><table className="w-full min-w-[680px] text-left text-sm"><thead className="bg-slate-50"><tr className="text-slate-500"><th className="p-3">File</th><th className="p-3">Status</th><th className="p-3">Rows</th><th className="p-3">Created</th><th className="p-3">Reused</th><th className="p-3">Skipped / failed</th></tr></thead><tbody>{importBatches.data?.map(batch => <tr key={batch.id} className="border-t border-slate-100"><td className="p-3"><button className="font-semibold text-emerald-800 underline underline-offset-2" onClick={() => void loadImportBatch(batch.id)}>{batch.originalFileName}</button></td><td className="p-3"><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{batch.status}</span></td><td className="p-3">{batch.totalRows}</td><td className="p-3">{batch.createdRows}</td><td className="p-3">{batch.reusedRows}</td><td className="p-3">{batch.skippedRows} / {batch.failedRows}</td></tr>)}</tbody></table>{!importBatches.isLoading && !importBatches.data?.length && <p className="p-5 text-center text-sm text-slate-500">No import batches for this campaign yet.</p>}</div></div></> : campaigns.isLoading ? <div className="rounded-2xl border border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">Loading authorized campaigns…</div> : campaigns.isError ? <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center"><p className="font-semibold text-rose-900">Campaigns could not be loaded.</p><p className="mt-1 text-sm text-rose-800">Retry the authorized campaign request before starting an import.</p><button className={`${input} mt-4`} onClick={() => void campaigns.refetch()}>Retry</button></div> : can('calling.campaigns.manage') ? <div className="flex flex-col items-center rounded-2xl border-2 border-dashed border-emerald-200 bg-gradient-to-br from-emerald-50/70 to-white px-5 py-10 text-center sm:py-14"><span aria-hidden="true" className="grid h-14 w-14 place-items-center rounded-2xl bg-emerald-100 text-2xl font-bold text-emerald-800">＋</span><h3 className="mt-4 text-xl font-bold text-slate-900">Create a campaign to start importing</h3><p className="mt-2 max-w-xl text-sm text-slate-600">A campaign keeps this upload, its assignments and calling performance in one authorized workspace.</p><button className={`${btn} mt-5`} onClick={() => void openCampaignEditor()}>Create Campaign</button></div> : <div className="rounded-2xl border border-slate-200 bg-slate-50 p-8 text-center"><h3 className="font-semibold text-slate-900">No campaign is available</h3><p className="mt-1 text-sm text-slate-600">Ask a campaign administrator to create or grant access to a campaign.</p></div>}</section>}

    {canAssign && <section id="calling-assign" className={`${box} space-y-4`}><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-lg font-semibold">Admin Assignment</h2><p className="text-sm text-slate-500">Select unassigned customers for bulk assignment, or reassign an active record.</p></div><div className="flex flex-wrap gap-2"><input aria-label="Search customers" placeholder="Search name or mobile" className={input} value={customerSearch} onChange={event => setCustomerSearch(event.target.value)}/><select aria-label="Filter assignments" className={input} value={customerFilter} onChange={event => setCustomerFilter(event.target.value as typeof customerFilter)}><option value="all">All customers</option><option value="assigned">Assigned</option><option value="unassigned">Unassigned</option></select></div></div><div className="grid gap-3 sm:grid-cols-2"><label className="text-sm">Employee<select className={`${input} mt-1 w-full`} value={activeEmployeeId} onChange={event => setEmployeeId(event.target.value)}><option value="">Select employee</option>{assignmentEmployees.map(employee => <option value={employee.id} key={employee.id}>{employee.fullName}</option>)}</select></label><label className="text-sm">Assignment reason<input className={`${input} mt-1 w-full`} minLength={2} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} placeholder="Reason (required on reassignment)"/></label></div>{employees.isError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">Assignable employees could not be loaded. Refresh the campaign data and try again.</p>}{!employees.isLoading && !employees.isError && !employees.data?.length && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">No active employees are available in this campaign's authorized team scope.</p>}{!employees.isLoading && !employees.isError && missingAssignmentEmployees.length > 0 && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{missingAssignmentEmployees.join(' and ')} {missingAssignmentEmployees.length === 1 ? 'is' : 'are'} not available in this campaign's active authorized employee list. Verify their active employee record and campaign team access.</p>}<div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{assignmentEmployees.map(employee => <article className="rounded-lg border border-emerald-100 bg-emerald-50/50 p-3" key={employee.id}><p className="text-sm font-medium">{employee.firstName} {employee.lastName ?? ''}</p><p className="text-xs text-slate-500">{employee.teamName ?? 'No team assigned'}</p><p className="text-2xl font-bold text-emerald-800">{employeeCounts.get(employee.id) ?? 0}</p><p className="text-xs text-slate-500">active assigned</p><div className="mt-2 h-1.5 overflow-hidden rounded-full bg-emerald-100"><div className="h-full rounded-full bg-emerald-600" style={{ width: `${Math.min(100, ((employeeCounts.get(employee.id) ?? 0) / Math.max(1, campaignCustomers.length)) * 100)}%` }}/></div></article>)}</div><div className="space-y-3 rounded-lg bg-slate-50 p-3"><div className="flex flex-wrap items-end gap-2"><label className="min-w-56 flex-1 text-sm">Select rows from the filtered list<input aria-label="Row numbers to select" className={`${input} mt-1 w-full`} placeholder="e.g. 1-50, 60-80" value={rowRangeInput} onChange={event => { setRowRangeInput(event.target.value); setRowRangeError(''); }}/></label><button type="button" className={input} disabled={busy || !rowRangeInput.trim()} onClick={selectRowsByRange}>Select Rows</button><span className="self-center text-sm font-medium text-slate-700">{selectedCustomerIds.length} selected</span><button type="button" className={input} disabled={busy || !selectedCustomerIds.length} onClick={() => { setSelectedCustomerIds([]); setRowRangeError(''); }}>Clear selection</button></div>{rowRangeError && <p role="alert" className="rounded bg-rose-50 p-2 text-sm text-rose-800">{rowRangeError}</p>}{bulkAssignmentProgress && <p role="status" className="rounded border border-sky-100 bg-sky-50 p-2 text-sm text-sky-900">Processed {bulkAssignmentProgress.processed}/{bulkAssignmentProgress.total} · {bulkAssignmentProgress.succeeded} successful · {bulkAssignmentProgress.failed} failed or unconfirmed · {bulkAssignmentProgress.pending} not attempted.{bulkAssignmentProgress.retryIds.length > 0 ? ' The failed and remaining customers stay selected for retry.' : ''}</p>}<p className="text-xs text-slate-500">Row numbers follow the current customer search and assignment filter; numbering starts at 1. Large assignments are processed as smaller transactions; failed and unprocessed customers remain selected for retry.</p><div className="flex flex-wrap items-center justify-between gap-3"><label className="flex items-center gap-2 text-sm"><input aria-label="Select all unassigned customers in this view" type="checkbox" disabled={busy || selectableCustomerIds.length === 0} checked={areAllCallingCustomersSelected(selectableCustomerIds, selectedCustomerIds)} onChange={event => setSelectedCustomerIds(ids => updateCallingCustomerSelection(ids, selectableCustomerIds, event.target.checked))}/>Select all unassigned in this view ({selectableCustomerIds.length})</label><button className={btn} disabled={busy || !assignmentEmployees.some(employee => employee.id === activeEmployeeId) || selectedEligibleCount === 0} onClick={() => void assignSelectedCustomers()}>{bulkAssignmentProgress?.retryIds.length ? `Retry remaining (${selectedEligibleCount})` : `Assign Selected Rows (${selectedEligibleCount})`}</button></div></div>{filteredCustomers.length > 0 && selectableCustomerIds.length === 0 && <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">These rows are already assigned or completed. Use Reassign for an assigned customer; a reason is required.</p>}{workflowError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{workflowError}</p>}{workflowMessage && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900">{workflowMessage}</p>}<div className="max-h-[28rem] space-y-2 overflow-auto">{filteredCustomers.map((row, index) => <article className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-100 p-3" key={row.campaignCustomerId}><div className="flex items-start gap-3"><span aria-label={`Row ${index + 1} in the filtered list`} className="mt-0.5 min-w-8 rounded bg-slate-100 px-2 py-1 text-center text-xs font-semibold text-slate-600">{index + 1}</span><input aria-label={`Select ${row.customer.fullName}`} title={row.workflowStatus === 'COMPLETED' ? 'Completed customers cannot be assigned' : row.activeAssignment ? 'Already assigned; use Reassign' : 'Select customer for assignment'} type="checkbox" className="mt-1" disabled={busy || Boolean(row.activeAssignment) || row.workflowStatus === 'COMPLETED'} checked={!row.activeAssignment && row.workflowStatus !== 'COMPLETED' && selectedCustomerIds.includes(row.campaignCustomerId)} onChange={event => setSelectedCustomerIds(ids => updateCallingCustomerSelection(ids, [row.campaignCustomerId], event.target.checked))}/><div><p className="font-medium">{row.customer.fullName}</p><p className="text-sm text-slate-500">{row.customer.mobile} · {row.activeAssignment ? `Assigned to ${employees.data?.find(employee => employee.id === row.activeAssignment?.employeeId)?.firstName ?? 'employee'}` : 'Unassigned'}</p></div></div><div className="flex gap-2"><button className={`${input} text-emerald-800`} onClick={() => { setAssignmentHistoryCustomerId(row.campaignCustomerId); selectCallHistory(row.campaignCustomerId); }}>History</button><button className={`${row.activeAssignment ? input : btn} ${row.activeAssignment ? 'text-emerald-800' : ''}`} disabled={busy || !assignmentEmployees.some(employee => employee.id === activeEmployeeId) || row.workflowStatus === 'COMPLETED' || Boolean(row.activeAssignment && row.activeAssignment.employeeId === activeEmployeeId)} onClick={() => void assignOrReassign(row)}>{row.workflowStatus === 'COMPLETED' ? 'Completed' : row.activeAssignment?.employeeId === activeEmployeeId ? 'Already assigned' : row.activeAssignment ? 'Reassign' : 'Assign'}</button></div></article>)}</div>{selectedHistoryCustomer && <div className="rounded-lg border border-emerald-100 p-4"><h3 className="font-semibold">Assignment history · {selectedHistoryCustomer.customer.fullName}</h3>{selectedHistoryCustomer.assignmentHistory?.length ? <ol className="mt-3 space-y-2">{selectedHistoryCustomer.assignmentHistory.map(entry => <li className="flex flex-wrap justify-between gap-2 border-b border-slate-100 pb-2 text-sm" key={entry.id}><span>{entry.employeeName} · {entry.reason || 'Assigned'}</span><span className="text-slate-500">{new Date(entry.assignedAt).toLocaleString()} {entry.endedAt ? `— ${new Date(entry.endedAt).toLocaleString()}` : '· Current'}</span></li>)}</ol> : <p className="mt-2 text-sm text-slate-500">No assignment changes recorded.</p>}</div>}</section>}

    {canQueue && <section id="calling-employee" className={`${box} space-y-4`}><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">My Calling Campaign</h2><p className="text-sm text-slate-500">{queue.data?.length ?? 0} active customers assigned to you</p></div><div className="flex items-center gap-2"><select className={input} aria-label="Progress campaign" value={selectedEmployeeCampaignId} onChange={event => { setEmployeeCampaignId(event.target.value); setCampaignId(event.target.value); }}><option value="">Select campaign</option>{campaigns.data?.filter(item => employeeCampaignIds.includes(item.id)).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select>{selectedEmployeeCampaignId && <button className={employeeProgress.data?.pausedAt ? btn : input} disabled={busy} onClick={() => void togglePause()}>{employeeProgress.data?.pausedAt ? 'Resume calling' : 'Pause calling'}</button>}</div></div><div className="flex flex-wrap gap-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900"><span>Queue: <strong>{employeeQueue.length}</strong></span><span>Paused: <strong>{employeeProgress.data?.pausedAt ? 'Yes' : 'No'}</strong></span><span>Campaign: <strong>{campaigns.data?.find(item => item.id === selectedEmployeeCampaignId)?.name ?? '—'}</strong></span></div>
      {queue.isLoading ? <p>Loading queue…</p> : employeeQueue.length ? <><div className="rounded-xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-white p-5"><div className="flex flex-wrap items-start justify-between gap-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Next customer</p><h3 className="mt-1 text-xl font-bold">{nextQueueItem?.customer.fullName}</h3><p className="mt-1 text-sm text-slate-600">{nextQueueItem?.campaign.name} · {nextQueueItem?.customer.mobile}</p><p className="mt-2 text-sm text-slate-600">{nextQueueItem?.customer.preferredLoanType ?? nextQueueItem?.campaign.loanType}{nextQueueItem?.customer.requestedLoanAmount ? ` · ₹${Number(nextQueueItem.customer.requestedLoanAmount).toLocaleString('en-IN')}` : ''}{nextQueueItem?.customer.monthlyIncome ? ` · Monthly income ₹${Number(nextQueueItem.customer.monthlyIncome).toLocaleString('en-IN')}` : ''}{nextQueueItem?.customer.city ? ` · ${nextQueueItem.customer.city}` : ''}</p></div><div className="flex flex-wrap gap-2"><button className={input} disabled={callableQueue.length < 2} onClick={() => nextQueueItem && setNextQueueAssignmentId(nextCallingQueueAssignmentId(callableQueue, nextQueueItem.assignmentId))}>Next Customer</button><button className={btn} disabled={!nextQueueItem || startingAssignmentIds.has(nextQueueItem.assignmentId) || activeAssignmentIds.has(nextQueueItem.assignmentId) || Boolean(employeeProgress.data?.pausedAt)} onClick={() => nextQueueItem && void startCall(nextQueueItem)}>{nextQueueItem && startingAssignmentIds.has(nextQueueItem.assignmentId) ? 'Starting...' : nextQueueItem && activeAssignmentIds.has(nextQueueItem.assignmentId) ? 'Call in progress' : 'CALL NOW'}</button></div></div></div><div className="grid gap-3">{employeeQueue.map(item => { const activeCall = visibleActiveAttempts.find(({ item: activeItem }) => activeItem.assignmentId === item.assignmentId); return <div className="space-y-3" key={item.assignmentId}><article className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-4" key={item.assignmentId}><div><p className="font-semibold">{can('customers.view') ? <Link className="hover:text-emerald-800 hover:underline" to={`/customers/${item.customer.id}`}>{item.customer.fullName}</Link> : item.customer.fullName}</p><p className="text-sm text-slate-600">{item.campaign.name} · {item.customer.mobile}</p><p className="mt-1 text-xs text-slate-500">{item.customer.preferredLoanType ?? item.campaign.loanType} · {item.customer.city ?? 'Location not provided'}{item.customer.requestedLoanAmount ? ` · ₹${Number(item.customer.requestedLoanAmount).toLocaleString('en-IN')}` : ''}</p><button className="mt-1 text-xs text-emerald-800 underline" onClick={() => selectCallHistory(item.campaignCustomerId)}>View call history</button></div><div className="flex gap-2"><a className={`${input} inline-flex items-center text-emerald-800`} href={`tel:${item.customer.mobile}`}>Dial</a><button className={btn} disabled={startingAssignmentIds.has(item.assignmentId) || activeAssignmentIds.has(item.assignmentId) || Boolean(employeeProgress.data?.pausedAt)} onClick={() => void startCall(item)}>{startingAssignmentIds.has(item.assignmentId) ? 'Starting...' : activeAssignmentIds.has(item.assignmentId) ? 'Call in progress' : 'CALL NOW'}</button></div></article>{activeCall && renderCallOutcomeForm(item, activeCall.attempt)}</div>; })}</div></> : <p className="text-sm text-slate-600">No assigned customers in an active campaign.</p>}

    </section>}

    {can('calling.history.view') && selectedHistoryId && <section id="calling-attempt-history" className={`${box} space-y-3`}><div className="flex items-center justify-between"><div><h2 className="text-lg font-semibold">Immutable call history</h2><p className="text-xs text-slate-500">Campaign customer {selectedHistoryId}</p></div><button className="text-sm text-slate-500" onClick={() => selectCallHistory('')}>Close</button></div>{history.isLoading ? <p>Loading history…</p> : history.data?.length ? <div className="overflow-x-auto"><table className="w-full min-w-[1000px] text-left text-sm"><thead><tr className="border-b text-slate-500"><th className="p-2">Date / time</th><th className="p-2">Customer</th><th className="p-2">Mobile</th><th className="p-2">Employee</th><th className="p-2">Campaign</th><th className="p-2">Outcome</th><th className="p-2">Previous remarks</th><th className="p-2">Callback</th></tr></thead><tbody>{history.data.map(attempt => <tr className="border-b border-slate-100 align-top" key={attempt.id}><td className="p-2">{new Date(attempt.callInitiatedAt).toLocaleString()}</td><td className="p-2">{attempt.customer?.fullName ?? '-'}</td><td className="p-2">{attempt.customer?.mobile ?? '-'}</td><td className="p-2">{[attempt.employee?.firstName, attempt.employee?.lastName].filter(Boolean).join(' ') || '—'}</td><td className="p-2">{attempt.campaign?.name ?? '—'}</td><td className="p-2">{attempt.connectionResult ?? 'Started'} · {attempt.interestStatus ?? 'Pending'}</td><td className="max-w-sm whitespace-pre-wrap p-2">{attempt.remarks || '—'}</td><td className="p-2">{attempt.callbackAt ? new Date(attempt.callbackAt).toLocaleString() : '—'}</td></tr>)}</tbody></table></div> : <p className="text-sm text-slate-600">No call history is available for this item in your scope.</p>}</section>}

    {canCallbacks && <section id="calling-history" className={`${box} space-y-3`}><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Calling History &amp; Callbacks</h2><p className="text-xs text-slate-500">Upcoming, overdue and completed callback records in your authorized scope.</p></div><div role="group" aria-label="Callback status filter" className="flex flex-wrap gap-1">{(['upcoming','overdue','completed','all'] as const).map(status => <button key={status} aria-pressed={callbackFilter === status} onClick={() => setCallbackFilter(status)} className={`${callbackFilter === status ? 'bg-emerald-700 text-white' : 'bg-slate-100 text-slate-700'} rounded-lg px-3 py-2 text-xs font-semibold capitalize`}>{status}</button>)}</div></div>{callbacks.isError ? <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-800">Callbacks could not be loaded. Retry the selected filter.</p> : callbacks.isLoading ? <p role="status">Loading callbacks...</p> : callbacks.data?.length ? <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead><tr className="border-b text-slate-500"><th className="p-2">Scheduled date/time</th><th className="p-2">Status</th><th className="p-2">Employee</th><th className="p-2">Campaign</th><th className="p-2">Customer</th><th className="p-2">Scheduled outcome</th><th className="p-2">Completion outcome</th><th className="p-2">Remarks</th><th className="p-2">History</th></tr></thead><tbody>{callbacks.data.map(item => <tr className="border-b border-slate-100" key={item.id}><td className="p-2">{new Date(item.callbackAt).toLocaleString()}</td><td className="p-2"><span className={`${item.callbackStatus === 'overdue' ? 'bg-rose-50 text-rose-800' : item.callbackStatus === 'completed' ? 'bg-slate-100 text-slate-700' : 'bg-emerald-50 text-emerald-800'} rounded-full px-2 py-1 text-xs font-semibold capitalize`}>{item.callbackStatus}</span></td><td className="p-2">{[item.employee?.firstName, item.employee?.lastName].filter(Boolean).join(' ') || '-'}</td><td className="p-2">{item.campaign?.name ?? '-'}</td><td className="p-2">{item.customer?.fullName ?? 'Customer'} &middot; {item.customer?.mobile}</td><td className="p-2">{item.interestStatus ?? item.connectionResult ?? 'Callback required'}</td><td className="p-2">{item.followup ? (item.followup.interestStatus ?? item.followup.connectionResult ?? 'Completed') : '-'}</td><td className="max-w-sm truncate p-2" title={item.remarks ?? ''}>{item.remarks || '-'}</td><td className="p-2"><button className="text-emerald-800 underline" onClick={() => selectCallHistory(item.campaignCustomerId)}>View calls</button></td></tr>)}</tbody></table></div> : <p className="text-sm text-slate-600">No {callbackFilter === 'all' ? '' : callbackFilter + ' '}callbacks in your scope.</p>}</section>}

    {canReport && <><section className={`${box} space-y-3`}><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">Calling Performance</h2><p className="text-sm text-slate-500">Employee-wise activity within your team and campaign scope.</p></div>{can('calling.reports.export') && <button className={btn} onClick={() => void exportReport()}>Download Excel</button>}</div>{visibleReportRows.length ? <><div className="grid gap-3 sm:grid-cols-3">{[['Attempts', visibleReportRows.reduce((sum, row) => sum + row.attempts, 0)], ['Connected', visibleReportRows.reduce((sum, row) => sum + row.connected, 0)], ['Interested', visibleReportRows.reduce((sum, row) => sum + row.interested, 0)]].map(([label, value]) => <article className="rounded-xl bg-emerald-50 p-4" key={String(label)}><p className="text-xs uppercase tracking-wide text-emerald-900">{label}</p><p className="mt-2 text-2xl font-bold text-emerald-900">{value}</p></article>)}</div><div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead><tr className="border-b text-slate-500"><th className="p-2">Campaign</th><th className="p-2">Employee</th><th className="p-2">Attempts</th><th className="p-2">Connected</th><th className="p-2">Interested / qualified</th><th className="p-2">Callbacks</th></tr></thead><tbody>{visibleReportRows.map(row => <tr className="border-b border-slate-100" key={`${row.campaignCode}-${row.employeeId}`}><td className="p-2">{row.campaignName}</td><td className="p-2">{row.employeeName}</td><td className="p-2">{row.attempts}</td><td className="p-2">{row.connected}</td><td className="p-2">{row.interested}</td><td className="p-2">{row.callbacks}</td></tr>)}</tbody></table></div></> : <p className="text-sm text-slate-600">No calling activity to report yet.</p>}</section><CallingCustomerCallDetails campaignId={selectedCampaignId}/></>}
  </section>;
}
