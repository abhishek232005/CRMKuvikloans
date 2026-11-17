import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { formatRoleCode } from './role-code';
import { MyPerformanceDashboard, TeamPerformanceDashboard } from '../components/DashboardContent';
import { OperationalDashboard } from '../components/OperationalDashboard';
import { useAuth } from '../context/AuthContext';
import { Link } from 'react-router-dom';

type Role = { id: string; name: string; code: string; status: string; permissionIds: string[] };
type Permission = { id: string; code: string; module: string; name: string };
type User = { id: string; firstName: string; lastName?: string | null; email: string; mobile?: string | null; roles: string[]; roleIds: string[]; status: string };
const field = 'rounded border border-slate-300 p-2.5';
const button = 'rounded bg-brand px-4 py-2 font-semibold text-white disabled:opacity-50';
export function DashboardPage() {
  const { user, can } = useAuth();
  const isAdmin = Boolean(user?.roles.some(role => ['super_admin', 'master_admin'].includes(role)));
  if (isAdmin && can('reports.view')) return <OperationalDashboard />;
  if (can('customers.view') || can('leads.view')) return <MyPerformanceDashboard />;
  return <section className="rounded-xl border border-amber-200 bg-amber-50 p-6"><h1 className="text-xl font-bold">Dashboard access is unavailable</h1><p className="mt-2 text-sm text-slate-700">Your role does not include CRM reporting permissions.</p></section>;
}

export function TeamPerformancePage() { return <TeamPerformanceDashboard />; }
export function SettingsPage() {
  const { logout, user } = useAuth();
  const isMasterAdmin = Boolean(user?.roles.includes('master_admin'));
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const email = user?.email ?? '';
  const [currentPassword, setCurrentPassword] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  async function verifyPassword() {
    setBusy(true); setError(''); setMessage(''); setVerified(false);
    try {
      await api.post('/auth/verify-password', { email, currentPassword });
      setVerified(true);
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  async function changePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setMessage('');
    const normalizedNewEmail = newEmail.trim().toLowerCase();
    if (!normalizedNewEmail && !newPassword) { setError('Provide a new email or password.'); return; }
    if (normalizedNewEmail === email.toLowerCase()) { setError('Choose a different email.'); return; }
    if (newPassword && newPassword.length < 12) { setError('New password must be at least 12 characters.'); return; }
    if (newPassword && newPassword !== confirmPassword) { setError('New password and confirmation do not match.'); return; }
    setBusy(true);
    try {
      await api.post('/auth/change-password', { email, currentPassword, ...(normalizedNewEmail ? { newEmail: normalizedNewEmail } : {}), ...(newPassword ? { newPassword } : {}) });
      setMessage('Credentials changed. Please sign in with your new credentials.');
      await logout();
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }

  const invalidateVerification = () => { setVerified(false); setError(''); setMessage(''); setNewEmail(''); setNewPassword(''); setConfirmPassword(''); };
  return <div className="space-y-5">
    <div><h1 className="text-2xl font-bold">Settings</h1><p className="mt-3 text-slate-600">Organisation and notification settings will be expanded with the operational CRM modules.</p></div>
    <section className="w-full max-w-xl rounded border bg-white p-4 sm:p-5">
      <h2 className="font-semibold">{isMasterAdmin ? 'Change Master Admin Password' : 'Change Super Admin Password'}</h2>
      <div className="mt-3 space-y-3">
        <label className="block space-y-1"><span className="text-sm font-medium">Signed-in Admin Email</span><input required readOnly type="email" autoComplete="username" value={email} className={`block w-full bg-slate-50 ${field}`}/></label>
        <label className="block space-y-1"><span className="text-sm font-medium">Current Password</span><input required type="password" autoComplete="current-password" value={currentPassword} onChange={event => { setCurrentPassword(event.target.value); invalidateVerification(); }} placeholder="Current password" className={`block w-full ${field}`}/></label>
        {!verified && <button type="button" disabled={busy || !email || !currentPassword} onClick={() => void verifyPassword()} className={button}>{busy ? 'Verifying…' : 'Verify Password'}</button>}
        {verified && <form onSubmit={changePassword} className="space-y-3">
          <label className="block space-y-1"><span className="text-sm font-medium">New Email</span><input type="email" autoComplete="email" value={newEmail} onChange={event => setNewEmail(event.target.value)} placeholder="New sign-in email" className={`block w-full ${field}`}/></label>
          <label className="block space-y-1"><span className="text-sm font-medium">New Password</span><input minLength={12} autoComplete="new-password" type="password" value={newPassword} onChange={event => setNewPassword(event.target.value)} placeholder="New password (at least 12 characters)" className={`block w-full ${field}`}/></label>
          <label className="block space-y-1"><span className="text-sm font-medium">Confirm New Password</span><input minLength={12} autoComplete="new-password" type="password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} placeholder="Confirm new password" className={`block w-full ${field}`}/></label>
          <button disabled={busy || (!newEmail.trim() && !newPassword)} className={button}>{busy ? 'Changing…' : 'Save Credentials'}</button>
        </form>}
      </div>
      <ErrorNote error={error}/>{message && <p className="mt-3 text-sm text-green-700">{message}</p>}
    </section>
    <EmployeePasswordManagement />
  </div>;
}

function EmployeePasswordManagement() {
  const [email, setEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  function resetVerification() { setVerified(false); setNewPassword(''); setConfirmPassword(''); setError(''); setMessage(''); }
  async function verifyEmployee() {
    setBusy(true); setError(''); setMessage(''); setVerified(false);
    try { await api.post('/users/verify-password', { email, currentPassword }); setVerified(true); }
    catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  async function changePassword(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setMessage('');
    if (newPassword.length < 12) { setError('New password must be at least 12 characters.'); return; }
    if (newPassword !== confirmPassword) { setError('New password and confirmation do not match.'); return; }
    setBusy(true);
    try {
      await api.post('/users/change-password', { email, currentPassword, newPassword });
      setMessage('Employee password changed. They can now sign in with the new password.');
      setVerified(false); setCurrentPassword(''); setNewPassword(''); setConfirmPassword('');
    } catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  return <section className="w-full max-w-xl rounded border bg-white p-4 sm:p-5">
    <h2 className="font-semibold">Change Employee Password</h2>
    <p className="mt-1 text-sm text-slate-500">Verify the employee’s current credentials before setting a new password.</p>
    <div className="mt-4 space-y-3">
      <label className="block space-y-1"><span className="text-sm font-medium">Employee Email</span><input required type="email" autoComplete="off" value={email} onChange={event => { setEmail(event.target.value); resetVerification(); }} placeholder="Employee email" className={`block w-full ${field}`}/></label>
      <label className="block space-y-1"><span className="text-sm font-medium">Employee Current Password</span><input required type="password" autoComplete="new-password" value={currentPassword} onChange={event => { setCurrentPassword(event.target.value); resetVerification(); }} placeholder="Current password" className={`block w-full ${field}`}/></label>
      {!verified && <button type="button" disabled={busy || !email || !currentPassword} onClick={() => void verifyEmployee()} className={button}>{busy ? 'Verifying…' : 'Verify Employee'}</button>}
      {verified && <form onSubmit={changePassword} className="space-y-3">
        <label className="block space-y-1"><span className="text-sm font-medium">New Password</span><input required minLength={12} type="password" autoComplete="new-password" value={newPassword} onChange={event => setNewPassword(event.target.value)} placeholder="New password (at least 12 characters)" className={`block w-full ${field}`}/></label>
        <label className="block space-y-1"><span className="text-sm font-medium">Confirm New Password</span><input required minLength={12} type="password" autoComplete="new-password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} placeholder="Confirm new password" className={`block w-full ${field}`}/></label>
        <button disabled={busy || newPassword.length < 12} className={button}>{busy ? 'Changing…' : 'Change Password'}</button>
      </form>}
    </div>
    <ErrorNote error={error}/>{message && <p className="mt-3 text-sm text-green-700">{message}</p>}
  </section>;
}
function errorText(error: unknown) { const e = error as { response?: { data?: { message?: string } }; message?: string }; return e.response?.data?.message ?? e.message ?? 'Request failed. Please try again.'; }
function ErrorNote({ error }: { error: unknown }) { return error ? <p role="alert" className="rounded bg-rose-50 p-3 text-sm text-rose-700">{errorText(error)}</p> : null; }

export function UsersPage() {
  const users = useQuery({ queryKey: ['users'], queryFn: async () => (await api.get('/users')).data.data as User[] });
  const roles = useQuery({ queryKey: ['roles'], queryFn: async () => (await api.get('/roles')).data.data as Role[] });
  const [recordSearch, setRecordSearch] = useState('');
  const customers = useQuery({ queryKey: ['assignment-customers', recordSearch], queryFn: async () => (await api.get('/customers', { params: { limit: 100, search: recordSearch || undefined } })).data.data as Array<{ id: string; businessId: string; fullName: string }> });
  const leads = useQuery({ queryKey: ['assignment-leads', recordSearch], queryFn: async () => (await api.get('/leads', { params: { limit: 100, search: recordSearch || undefined } })).data.data as Array<{ id: string; businessId: string }> });
  const applications = useQuery({ queryKey: ['assignment-applications', recordSearch], queryFn: async () => (await api.get('/applications', { params: { limit: 100, search: recordSearch || undefined } })).data.data as Array<{ id: string; businessId: string }> });
  const [editing, setEditing] = useState<User | null>(null); const [error, setError] = useState(''); const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  const [entityType, setEntityType] = useState<'customer' | 'lead' | 'application'>('customer'); const [recordId, setRecordId] = useState(''); const [assigneeId, setAssigneeId] = useState('');
  async function save(event: React.FormEvent<HTMLFormElement>) { event.preventDefault(); setError(''); setMessage(''); setBusy(true); const form = new FormData(event.currentTarget); const roleIds = form.getAll('roleIds').map(String); const password = String(form.get('password') || ''); const payload = { firstName: String(form.get('firstName')), lastName: String(form.get('lastName') || ''), email: String(form.get('email')), mobile: String(form.get('mobile') || '') || null, roleIds, status: String(form.get('status') || 'active'), ...(password ? { password } : {}) }; try { if (editing) await api.put(`/users/${editing.id}`, payload); else await api.post('/users', payload); setMessage(editing ? 'User updated.' : 'User created.'); setEditing(null); event.currentTarget.reset(); await users.refetch(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } }
  async function assignRecord(event: React.FormEvent<HTMLFormElement>) { event.preventDefault(); setError(''); setMessage(''); try { await api.post('/assignments', { entityType, recordId, userId: assigneeId }); setMessage(`${entityType} assigned successfully.`); setRecordId(''); } catch (e) { setError(errorText(e)); } }
  const assignmentRows = entityType === 'customer' ? customers.data ?? [] : entityType === 'lead' ? leads.data ?? [] : applications.data ?? [];
  const activeRoles = roles.data?.filter(role => role.status === 'active') ?? [];
  return <div className="space-y-5"><header><h1 className="text-2xl font-bold">Users</h1><p className="mt-1 text-sm text-slate-500">Create users and manage their role access and status.</p></header>
    <form key={editing?.id ?? 'new'} onSubmit={save} className="grid max-w-4xl gap-3 rounded border bg-white p-5 md:grid-cols-2">
      <input required name="firstName" defaultValue={editing?.firstName} placeholder="First name" className={field}/><input name="lastName" defaultValue={editing?.lastName ?? ''} placeholder="Last name" className={field}/>
      <input name="mobile" defaultValue={editing?.mobile ?? ''} placeholder="WhatsApp mobile (e.g. +91 9521804871)" className={field}/>
      <input required name="email" type="email" defaultValue={editing?.email} placeholder="Email" className={field}/>
      <input required={!editing} minLength={12} name="password" type="password" placeholder={editing ? 'Reset password (optional, 12+ characters)' : 'Initial password (12+ characters)'} className={field}/>
      <label className="text-sm font-medium md:col-span-2">Roles <span className="font-normal text-slate-500">(select one or more)</span><div className="mt-2 grid gap-2 sm:grid-cols-2">{activeRoles.map(role => <label key={role.id} className="flex items-center gap-2 rounded border p-2 font-normal"><input type="checkbox" name="roleIds" value={role.id} defaultChecked={editing?.roleIds.includes(role.id)}/>{role.name}</label>)}</div></label>
      {editing && <label className="text-sm font-medium">Status<select name="status" defaultValue={editing.status} className={`mt-1 block w-full ${field}`}><option value="active">Active</option><option value="inactive">Inactive</option></select></label>}
      <div className="flex items-center gap-2 md:col-span-2"><button disabled={busy || roles.isLoading} className={button}>{busy ? 'Saving…' : editing ? 'Save user' : 'Create user'}</button>{editing && <button type="button" onClick={() => { setEditing(null); setError(''); }} className="rounded border px-4 py-2">Cancel</button>}</div>
      {error && <div className="md:col-span-2"><ErrorNote error={error}/></div>}{message && <p className="text-sm text-green-700 md:col-span-2">{message}</p>}
    </form>
    <ErrorNote error={users.error}/><ErrorNote error={roles.error}/>
    <section className="rounded border bg-white p-5"><h2 className="font-semibold">Assign Customer, Lead or Application</h2><form onSubmit={assignRecord} className="mt-3 grid gap-3 md:grid-cols-5"><select value={entityType} onChange={e=>{setEntityType(e.target.value as typeof entityType);setRecordId('');}} className={field}><option value="customer">Customer</option><option value="lead">Lead</option><option value="application">Application</option></select><input value={recordSearch} onChange={e=>{setRecordSearch(e.target.value);setRecordId('');}} placeholder="Search all records" className={field}/><select required value={recordId} onChange={e=>setRecordId(e.target.value)} className={field}><option value="">Select record</option>{assignmentRows.map(row=><option key={row.id} value={row.id}>{'fullName' in row ? `${row.businessId} · ${row.fullName}` : row.businessId}</option>)}</select><select required value={assigneeId} onChange={e=>setAssigneeId(e.target.value)} className={field}><option value="">Assign to active user</option>{users.data?.filter(user=>user.status==='active').map(user=>{const name=[user.firstName,user.lastName].filter(Boolean).join(' ').trim() || 'Name not set'; const roles=user.roles.length ? user.roles.join(', ') : 'No role assigned'; return <option key={user.id} value={user.id}>{name} · {roles}</option>;})}</select><button className={button}>Assign / Reassign</button></form></section>
    <div className="overflow-x-auto rounded border bg-white"><table className="w-full min-w-[850px] text-left text-sm"><thead className="bg-slate-50 text-slate-500"><tr>{['User ID','Name','Email','Roles','Status','Actions'].map(x=><th className="p-3" key={x}>{x}</th>)}</tr></thead><tbody>{users.isLoading ? <tr><td className="p-4" colSpan={6}>Loading users…</td></tr> : users.data?.map(user=><tr key={user.id} className="border-t"><td className="p-3 font-mono text-xs">{user.id}</td><td className="p-3">{user.firstName} {user.lastName}</td><td className="p-3">{user.email}</td><td className="p-3">{user.roles.join(', ') || 'No roles'}</td><td className="p-3 capitalize">{user.status}</td><td className="p-3"><button className="rounded border px-3 py-1" onClick={()=>{setEditing(user);setError('');setMessage('');window.scrollTo({top:0,behavior:'smooth'});}}>Edit / Reset password</button></td></tr>)}</tbody></table></div>
  </div>;
}

export function RolesPage() {
  const roles = useQuery({ queryKey: ['roles'], queryFn: async () => (await api.get('/roles')).data.data as Role[] });
  const permissions = useQuery({ queryKey: ['permissions'], queryFn: async () => (await api.get('/permissions')).data.data as Permission[] });
  const [editing, setEditing] = useState<Role | null>(null); const [error, setError] = useState(''); const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  const grouped = useMemo(() => Object.entries((permissions.data ?? []).reduce<Record<string, Permission[]>>((groups, permission) => { (groups[permission.module] ??= []).push(permission); return groups; }, {})), [permissions.data]);
  async function save(event: React.FormEvent<HTMLFormElement>) { event.preventDefault(); setError(''); setMessage(''); setBusy(true); const form = new FormData(event.currentTarget); const payload = { name: String(form.get('name')).trim(), code: formatRoleCode(String(form.get('code')), editing?.code), permissionIds: form.getAll('permissionIds').map(String), ...(editing ? { status: String(form.get('status')) } : {}) }; try { if (editing) await api.put(`/roles/${editing.id}`, payload); else await api.post('/roles', payload); setMessage(editing ? 'Role and permissions updated.' : 'Role created.'); setEditing(null); event.currentTarget.reset(); await roles.refetch(); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } }
  return <div className="space-y-5"><header><h1 className="text-2xl font-bold">Roles &amp; Permissions</h1><p className="mt-1 text-sm text-slate-500">Choose the exact permissions each role needs. Updates take effect on the user’s next request.</p></header>
    <form key={editing?.id ?? 'new'} onSubmit={save} className="space-y-4 rounded border bg-white p-5"><div className="grid gap-3 md:grid-cols-2"><label className="text-sm font-medium">Role name<input required minLength={3} maxLength={120} name="name" defaultValue={editing?.name} placeholder="Role Name" className={`mt-1 block w-full ${field}`}/></label><label className="text-sm font-medium">Role code<input required minLength={3} maxLength={80} name="code" defaultValue={editing?.code} pattern="[A-Za-z_ ]+" title="Use letters, spaces, and underscores" placeholder="Role code" className={`mt-1 block w-full ${field}`}/><span className="text-xs font-normal text-slate-500">Enter the full code; spaces become underscores and capitalization is applied when saved.</span></label>{editing && <label className="text-sm font-medium">Status<select name="status" defaultValue={editing.status} className={`mt-1 block w-full ${field}`}><option value="active">Active</option><option value="inactive">Inactive</option></select></label>}</div>
      <div><h2 className="font-semibold">Permissions</h2><p className="text-sm text-slate-500">No permissions are selected automatically.</p><div className="mt-3 grid gap-3 md:grid-cols-2 xl:grid-cols-3">{grouped.map(([module, items])=><fieldset key={module} className="rounded border p-3"><legend className="px-1 font-medium capitalize">{module.replaceAll('_',' ')}</legend><div className="space-y-2">{items.map(permission=><label key={permission.id} className="flex items-start gap-2 text-sm"><input type="checkbox" name="permissionIds" value={permission.id} defaultChecked={editing?.permissionIds.includes(permission.id)} className="mt-0.5"/><span><span className="block">{permission.name}</span><span className="text-xs text-slate-500">{permission.code}</span></span></label>)}</div></fieldset>)}</div></div>
      <div className="flex gap-2"><button disabled={busy || permissions.isLoading} className={button}>{busy ? 'Saving…' : editing ? 'Save role' : 'Create role'}</button>{editing && <button type="button" className="rounded border px-4 py-2" onClick={()=>{setEditing(null);setError('');}}>Cancel</button>}</div><ErrorNote error={error}/>{message && <p className="text-sm text-green-700">{message}</p>}
    </form>
    <ErrorNote error={roles.error}/><ErrorNote error={permissions.error}/>
    <section className="overflow-hidden rounded border bg-white"><h2 className="border-b p-4 font-semibold">Roles</h2><div className="divide-y">{roles.data?.map(role=><article key={role.id} className="flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="font-medium">{role.name} <span className={`ml-2 rounded px-2 py-0.5 text-xs ${role.status==='active'?'bg-green-50 text-green-700':'bg-slate-100 text-slate-600'}`}>{role.status}</span></p><p className="text-xs text-slate-500">{role.code} · {role.permissionIds.length} permissions</p></div><button className="rounded border px-3 py-1.5 text-sm" onClick={()=>{setEditing(role);setError('');setMessage('');window.scrollTo({top:0,behavior:'smooth'});}}>Edit role</button></article>)}</div></section>
  </div>;
}
