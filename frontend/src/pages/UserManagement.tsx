import React, { useEffect, useState } from 'react';
import { isAxiosError } from 'axios';
import { AlertCircle, CheckCircle2, Edit3, Mail, Power, RefreshCw, Search, ShieldCheck, Trash2, TriangleAlert, UserPlus, UsersRound, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { axiosInstance } from '../services/api';
import { SidebarLayout } from '../components/SidebarLayout';
import { errorMessage } from '../services/projectApi';
import { UserFormSchema, validationMessage } from '../lib/formValidation';
import { RegisterSchema } from '../lib/authValidation';

const CreateUserSchema = UserFormSchema.extend({ password: RegisterSchema.shape.password });

interface User {
  id: number;
  name: string;
  email: string;
  roles: string[];
  isActive?: boolean;
}

interface UserForm {
  name: string;
  email: string;
  role: string;
}

const emptyForm: UserForm = { name: '', email: '', role: 'DEVELOPER' };
const roleLabel = (role: string) => role.replace(/^ROLE_/, '').replace(/_/g, ' ');
const roleStyle = (role: string) => {
  const normalized = role.toUpperCase();
  if (normalized.includes('ADMIN')) return 'border-violet-500/30 bg-violet-500/15 text-violet-700 dark:text-violet-300';
  if (normalized.includes('DEVOPS')) return 'border-sky-500/30 bg-sky-500/15 text-sky-700 dark:text-sky-300';
  return 'border-op-accent/30 bg-op-accent/10 text-op-accent';
};

export const UserManagement: React.FC = () => {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [form, setForm] = useState<UserForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [userToDelete, setUserToDelete] = useState<User | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [togglingUserId, setTogglingUserId] = useState<number | null>(null);
  const [newUser, setNewUser] = useState({ name: '', email: '', password: '', role: 'DEVELOPER' });

  const fetchUsers = async () => {
    try {
      const response = await axiosInstance.get<User[]>('/users');
      setUsers(Array.isArray(response.data) ? response.data : []);
      setError('');
    } catch (requestError) {
      console.error('Failed to fetch users', requestError);
      setError(errorMessage(requestError, `Unable to load users (${(isAxiosError(requestError) && requestError.response?.status) || 'network error'})`));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchUsers(); }, []);

  const visibleUsers = users.filter((user) =>
    `${user.name} ${user.email} ${user.roles.join(' ')}`.toLowerCase().includes(search.trim().toLowerCase())
  );
  const activeUsers = users.filter((user) => user.isActive !== false).length;

  const openEditor = (user: User) => {
    setEditingUser(user);
    setForm({ name: user.name, email: user.email, role: user.roles[0] || 'DEVELOPER' });
    setError('');
  };

  const closeEditor = () => {
    if (!saving) {
      setEditingUser(null);
      setForm(emptyForm);
    }
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingUser || saving) return;
    const result = UserFormSchema.safeParse(form);
    if (!result.success) { setError(validationMessage(result.error)); return; }
    setSaving(true);
    setError('');
    try {
      await axiosInstance.put(`/users/${editingUser.id}`, { name: result.data.name, email: result.data.email, roles: [result.data.role] });
      setNotice(`${form.name} was updated successfully.`);
      setEditingUser(null);
      setForm(emptyForm);
      await fetchUsers();
    } catch (requestError) {
      setError(errorMessage(requestError, 'Unable to save user changes.'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (user: User) => {
    setUserToDelete(user);
  };

  const confirmDelete = async () => {
    if (!userToDelete) return;
    setDeleting(true);
    try {
      await axiosInstance.delete(`/users/${userToDelete.id}`);
      setNotice(`${userToDelete.name} was removed.`);
      setUserToDelete(null);
      await fetchUsers();
    } catch (requestError) {
      setError(errorMessage(requestError, 'Unable to delete user.'));
    } finally {
      setDeleting(false);
    }
  };

  const createUser = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const result = CreateUserSchema.safeParse(newUser);
    if (!result.success) { setError(validationMessage(result.error)); return; }
    setSaving(true); setError('');
    try { await axiosInstance.post('/users', { ...result.data, roles: [result.data.role] }); setNotice(`${newUser.name} was added to the workspace.`); setCreatingUser(false); setNewUser({ name: '', email: '', password: '', role: 'DEVELOPER' }); await fetchUsers(); }
    catch (requestError) { setError(errorMessage(requestError, 'Unable to create user.')); }
    finally { setSaving(false); }
  };
  const toggleUserStatus = async (user: User) => {
    if (togglingUserId !== null) return;
    setTogglingUserId(user.id);
    try { await axiosInstance.patch(`/users/${user.id}/status`, { active: user.isActive === false }); setNotice(`${user.name} is now ${user.isActive === false ? 'active' : 'disabled'}.`); await fetchUsers(); }
    catch (requestError) { setError(errorMessage(requestError, 'Unable to update user status.')); }
    finally { setTogglingUserId(null); }
  };

  if (loading) return <SidebarLayout><div className="p-8 text-sm font-medium text-op-muted">Loading users...</div></SidebarLayout>;

  return (
    <SidebarLayout>
      <div className="mx-auto flex min-h-full max-w-[1500px] flex-col gap-6 p-5 md:p-8">
        <header className="relative overflow-hidden rounded-3xl border border-op-border bg-op-surface px-6 py-7 shadow-sm md:px-8">
          <div className="pointer-events-none absolute -right-12 -top-16 h-48 w-48 rounded-full bg-op-accent/15 blur-3xl" />
          <div className="relative flex flex-col justify-between gap-6 md:flex-row md:items-end">
          <div>
            <div className="mb-3 flex items-center gap-2 text-[11px] font-black uppercase tracking-[0.18em] text-op-accent"><span className="grid h-7 w-7 place-items-center rounded-lg bg-op-accent/20"><ShieldCheck className="h-4 w-4" /></span> Access governance</div>
            <h1 className="text-3xl font-black tracking-tight text-op-fg md:text-4xl">User management</h1>
            <p className="mt-2 max-w-xl text-sm leading-6 text-op-muted">Review platform identities, manage permissions, and keep your workspace access secure.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold"><span className="rounded-full border border-op-border bg-op-raised px-3.5 py-2 text-op-fg shadow-sm">{users.length} {users.length === 1 ? 'identity' : 'identities'}</span><span className="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-3.5 py-2 text-emerald-700 dark:text-emerald-300">{activeUsers} active</span><button type="button" onClick={() => setCreatingUser(true)} className="inline-flex items-center gap-1.5 rounded-full bg-op-accent px-3.5 py-2 text-op-accent-fg shadow-sm transition hover:bg-op-accent-hover"><UserPlus className="h-3.5 w-3.5" />Add user</button></div>
          </div>
        </header>

        {notice && <div className="flex items-start justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3.5 text-emerald-900 dark:text-emerald-200 shadow-sm" role="status"><div className="flex items-start gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-emerald-500/20 text-emerald-700 dark:text-emerald-300"><CheckCircle2 className="h-4 w-4" /></span><div><p className="text-xs font-black uppercase tracking-wider text-emerald-700 dark:text-emerald-300">Changes saved</p><p className="mt-0.5 text-sm font-medium">{notice}</p></div></div><button type="button" onClick={() => setNotice('')} aria-label="Dismiss success message" className="rounded-lg p-1.5 text-emerald-700 dark:text-emerald-300 transition hover:bg-emerald-500/20"><X className="h-4 w-4" /></button></div>}
        {error && <div className="flex items-start justify-between gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3.5 text-rose-900 dark:text-rose-200 shadow-sm" role="alert"><div className="flex items-start gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-rose-500/20 text-rose-700 dark:text-rose-300"><AlertCircle className="h-4 w-4" /></span><div><p className="text-xs font-black uppercase tracking-wider text-rose-700 dark:text-rose-300">Unable to complete action</p><p className="mt-0.5 text-sm font-medium">{error}</p></div></div><button type="button" onClick={() => setError('')} aria-label="Dismiss error message" className="rounded-lg p-1.5 text-rose-700 dark:text-rose-300 transition hover:bg-rose-500/20"><X className="h-4 w-4" /></button></div>}

        <section className="overflow-hidden rounded-3xl border border-op-border bg-op-surface shadow-sm" aria-label="Platform users">
          <div className="flex flex-col gap-4 border-b border-op-border px-5 py-5 sm:flex-row sm:items-center sm:justify-between md:px-6">
            <div><h2 className="text-base font-black text-op-fg">Workspace directory</h2><p className="mt-1 text-xs text-op-muted">{visibleUsers.length} {visibleUsers.length === 1 ? 'person' : 'people'} shown</p></div>
            <div className="flex items-center gap-2"><label className="relative block"><Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-op-muted" /><input aria-label="Search people or roles" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search people or roles" className="w-full rounded-xl border border-op-border bg-op-raised py-2.5 pl-9 pr-3 text-sm text-op-fg outline-none transition placeholder:text-op-subtle focus:border-op-accent/80 focus:bg-op-surface focus:ring-4 focus:ring-op-accent/10 sm:w-60" /></label><button type="button" onClick={() => { setLoading(true); fetchUsers(); }} title="Refresh directory" aria-label="Refresh directory" className="rounded-xl border border-op-border p-2.5 text-op-muted transition hover:border-op-accent/30 hover:bg-op-accent/10 hover:text-op-accent"><RefreshCw className="h-4 w-4" /></button></div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] table-fixed text-left">
              <colgroup><col className="w-[27%]" /><col className="w-[31%]" /><col className="w-[18%]" /><col className="w-[14%]" /><col className="w-[10%]" /></colgroup>
              <thead className="border-b border-op-border bg-op-raised text-[10px] font-black uppercase tracking-[0.16em] text-op-muted"><tr><th className="px-6 py-4">Identity</th><th className="px-6 py-4">Email</th><th className="px-6 py-4">Role</th><th className="px-6 py-4">Status</th><th className="px-6 py-4 text-right">Actions</th></tr></thead>
              <tbody className="divide-y divide-op-border">
                {visibleUsers.map((user) => <tr key={user.id} className="group transition-colors hover:bg-op-raised/60">
                  <td className="px-6 py-4"><div className="flex items-center gap-3"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-op-accent/20 text-xs font-black text-op-accent ring-1 ring-op-accent/20">{user.name.slice(0, 2).toUpperCase()}</div><div className="min-w-0"><div className="truncate text-sm font-bold text-op-fg">{user.name}</div><div className="mt-0.5 font-mono text-[10px] font-medium text-op-subtle">ID-{String(user.id).padStart(4, '0')}</div></div></div></td>
                  <td className="truncate px-6 py-4 text-sm text-op-muted">{user.email}</td>
                  <td className="px-6 py-4"><span className={`inline-flex rounded-lg border px-2.5 py-1 text-[10px] font-black uppercase tracking-wide ${roleStyle(user.roles[0] || '')}`}>{roleLabel(user.roles[0] || 'UNASSIGNED')}</span></td>
                  <td className="px-6 py-4"><span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ${user.isActive === false ? 'bg-op-raised text-op-muted' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'}`}><span className={`h-1.5 w-1.5 rounded-full ${user.isActive === false ? 'bg-op-subtle' : 'bg-emerald-500'}`} />{user.isActive === false ? 'Inactive' : 'Active'}</span></td>
                  <td className="px-6 py-4"><div className="flex justify-end gap-1"><button type="button" onClick={() => openEditor(user)} title={`Edit ${user.name}`} aria-label={`Edit ${user.name}`} className="rounded-lg border border-transparent p-2 text-op-muted transition-all hover:border-op-accent/20 hover:bg-op-accent/15 hover:text-op-accent"><Edit3 className="h-4 w-4" /></button><button type="button" disabled={togglingUserId === user.id} onClick={() => toggleUserStatus(user)} title={user.isActive === false ? `Enable ${user.name}` : `Disable ${user.name}`} aria-label={user.isActive === false ? `Enable ${user.name}` : `Disable ${user.name}`} className="rounded-lg border border-transparent p-2 text-op-muted transition-all hover:border-amber-500/30 hover:bg-amber-500/15 hover:text-amber-700 dark:hover:text-amber-300 disabled:opacity-50"><Power className="h-4 w-4" /></button><button type="button" onClick={() => handleDelete(user)} title={`Delete ${user.name}`} aria-label={`Delete ${user.name}`} className="rounded-lg border border-transparent p-2 text-op-muted transition-all hover:border-rose-500/30 hover:bg-rose-500/15 hover:text-rose-700 dark:hover:text-rose-300"><Trash2 className="h-4 w-4" /></button></div></td>
                </tr>)}
              </tbody>
            </table>
          </div>
          {!error && users.length === 0 && <div className="px-6 py-14 text-center"><UsersRound className="mx-auto mb-3 h-9 w-9 text-op-subtle" /><p className="text-sm font-bold text-op-fg">No users found</p><p className="mt-1 text-xs text-op-muted">New workspace members will appear here.</p></div>}
          {!error && users.length > 0 && visibleUsers.length === 0 && <div className="px-6 py-14 text-center"><Search className="mx-auto mb-3 h-8 w-8 text-op-subtle" /><p className="text-sm font-bold text-op-fg">No matching users</p><button type="button" onClick={() => setSearch('')} className="mt-2 text-xs font-bold text-op-accent hover:text-op-accent-hover">Clear search</button></div>}
        </section>
      </div>

      {editingUser && createPortal(
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="edit-user-title">
          <div className="fixed inset-0 bg-black/60 backdrop-blur-md" onClick={closeEditor} aria-hidden="true" />
          <form onSubmit={handleSave} noValidate className="relative z-10 w-full max-w-xl max-h-[90dvh] overflow-y-auto rounded-3xl border border-op-border bg-op-surface shadow-[0_24px_80px_rgba(15,23,42,0.28)] animate-fade-in-up">
            <div className="relative overflow-hidden bg-gradient-to-br from-op-accent via-op-accent to-op-accent-hover px-6 pb-14 pt-6 text-op-accent-fg">
              <div className="absolute -right-12 -top-12 h-36 w-36 rounded-full bg-white/15 blur-2xl" />
              <div className="relative flex items-start justify-between">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.2em] text-op-accent-fg">Identity record</p>
                  <h2 id="edit-user-title" className="mt-2 text-2xl font-black tracking-tight">Edit user</h2>
                  <p className="mt-1 text-sm text-op-accent-fg">Update workspace access details.</p>
                </div>
                <button type="button" onClick={closeEditor} aria-label="Close edit dialog" className="rounded-xl border border-white/15 bg-op-accent-fg/10 p-2 text-op-accent-fg/80 transition hover:bg-op-accent-fg/20 hover:text-op-accent-fg cursor-pointer">
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="relative -mt-8 px-6 pb-6">
              <div className="mb-6 flex items-center gap-3 rounded-2xl border border-op-border bg-op-surface p-3 shadow-lg shadow-slate-900/5">
                <div className="grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br from-op-accent/20 to-op-accent/30 text-sm font-black text-op-accent">
                  {editingUser.name.slice(0, 2).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-black text-op-fg">{editingUser.name}</p>
                  <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-op-muted">
                    <Mail className="h-3.5 w-3.5 text-op-accent" />{editingUser.email}
                  </p>
                </div>
              </div>
              <div className="grid gap-4">
                {error && <p role="alert" className="text-sm font-semibold text-rose-600 dark:text-rose-400">{error}</p>}
                <label className="grid gap-2 text-xs font-black text-op-muted">
                  Full name
                  <input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} className="rounded-xl border border-op-border bg-op-raised px-4 py-3 text-sm font-semibold text-op-fg outline-none transition placeholder:text-op-subtle focus:border-op-accent/80 focus:bg-op-surface focus:ring-4 focus:ring-op-accent/10" />
                </label>
                <label className="grid gap-2 text-xs font-black text-op-muted">
                  Email address
                  <input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} className="rounded-xl border border-op-border bg-op-raised px-4 py-3 text-sm font-semibold text-op-fg outline-none transition focus:border-op-accent/80 focus:bg-op-surface focus:ring-4 focus:ring-op-accent/10" />
                </label>
                <label className="grid gap-2 text-xs font-black text-op-muted">
                  Platform role
                  <select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value })} className="rounded-xl border border-op-border bg-op-raised px-4 py-3 text-sm font-bold text-op-fg outline-none transition focus:border-op-accent/80 focus:bg-op-surface focus:ring-4 focus:ring-op-accent/10">
                    <option value="ADMIN">Administrator</option>
                    <option value="DEVELOPER">Developer</option>
                    <option value="DEVOPS">DevOps Engineer</option>
                  </select>
                </label>
              </div>
            </div>
            <div className="flex flex-col-reverse gap-3 border-t border-op-border bg-op-raised/60 px-6 py-5 sm:flex-row sm:justify-end">
              <button type="button" onClick={closeEditor} disabled={saving} className="rounded-xl border border-op-border bg-op-surface px-4 py-2.5 text-sm font-bold text-op-fg transition hover:bg-op-raised disabled:opacity-60 cursor-pointer">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="rounded-xl bg-gradient-to-r from-op-accent to-op-accent-hover px-5 py-2.5 text-sm font-bold text-op-accent-fg shadow-lg shadow-op-accent/30 transition hover:-translate-y-0.5 hover:shadow-op-accent/40 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer">
                {saving ? 'Saving changes...' : 'Save changes'}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {creatingUser && createPortal(
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 sm:p-6" role="dialog" aria-modal="true" aria-labelledby="create-user-title">
          <div className="fixed inset-0 bg-black/60 backdrop-blur-md" onClick={() => setCreatingUser(false)} aria-hidden="true" />
          <form onSubmit={createUser} noValidate className="relative z-10 w-full max-w-lg max-h-[90dvh] overflow-y-auto rounded-3xl border border-op-border bg-op-surface shadow-2xl animate-fade-in-up">
            <div className="bg-gradient-to-r from-op-accent to-op-accent-hover px-6 py-5 text-op-accent-fg">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.2em] text-op-accent-fg">Workspace access</p>
                  <h2 id="create-user-title" className="mt-1 text-xl font-black">Add a user</h2>
                </div>
                <button type="button" onClick={() => setCreatingUser(false)} aria-label="Close dialog" className="rounded-xl bg-op-accent-fg/10 p-2 hover:bg-op-accent-fg/20 cursor-pointer">
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>
            <div className="grid gap-4 p-6">
              {error && <p role="alert" className="text-sm font-semibold text-rose-600 dark:text-rose-400">{error}</p>}
              <label className="grid gap-2 text-xs font-black text-op-muted">
                Full name
                <input required value={newUser.name} onChange={(e) => setNewUser({ ...newUser, name: e.target.value })} className="rounded-xl border border-op-border bg-op-raised px-4 py-3 text-sm text-op-fg outline-none focus:border-op-accent/80 focus:ring-4 focus:ring-op-accent/10" />
              </label>
              <label className="grid gap-2 text-xs font-black text-op-muted">
                Email address
                <input required type="email" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} className="rounded-xl border border-op-border bg-op-raised px-4 py-3 text-sm text-op-fg outline-none focus:border-op-accent/80 focus:ring-4 focus:ring-op-accent/10" />
              </label>
              <label className="grid gap-2 text-xs font-black text-op-muted">
                Temporary password
                <input required minLength={8} type="password" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} className="rounded-xl border border-op-border bg-op-raised px-4 py-3 text-sm text-op-fg outline-none focus:border-op-accent/80 focus:ring-4 focus:ring-op-accent/10" />
              </label>
              <label className="grid gap-2 text-xs font-black text-op-muted">
                Role
                <select value={newUser.role} onChange={(e) => setNewUser({ ...newUser, role: e.target.value })} className="rounded-xl border border-op-border bg-op-raised px-4 py-3 text-sm font-bold text-op-fg outline-none focus:border-op-accent/80 focus:ring-4 focus:ring-op-accent/10">
                  <option value="DEVELOPER">Developer</option>
                  <option value="DEVOPS">DevOps Engineer</option>
                  <option value="ADMIN">Administrator</option>
                </select>
              </label>
            </div>
            <div className="flex justify-end gap-3 border-t border-op-border bg-op-raised/60 px-6 py-4">
              <button type="button" onClick={() => setCreatingUser(false)} className="rounded-xl border border-op-border bg-op-surface px-4 py-2.5 text-sm font-bold text-op-fg hover:bg-op-raised cursor-pointer">
                Cancel
              </button>
              <button disabled={saving} className="rounded-xl bg-op-accent-hover px-4 py-2.5 text-sm font-bold text-op-accent-fg disabled:opacity-60 cursor-pointer">
                {saving ? 'Adding...' : 'Add user'}
              </button>
            </div>
          </form>
        </div>,
        document.body
      )}

      {userToDelete && createPortal(
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 sm:p-6" role="alertdialog" aria-modal="true" aria-labelledby="delete-user-title">
          <div className="fixed inset-0 bg-black/60 backdrop-blur-md" onClick={() => setUserToDelete(null)} aria-hidden="true" />
          <div className="relative z-10 w-full max-w-md overflow-hidden rounded-3xl border border-op-border bg-op-surface shadow-[0_24px_80px_rgba(15,23,42,0.28)] animate-fade-in-up">
            <div className="h-1.5 bg-gradient-to-r from-rose-500 via-rose-500 to-orange-400" />
            <div className="p-6">
              <div className="flex items-start gap-4">
                <div className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-rose-500/15 text-rose-600 dark:text-rose-400">
                  <TriangleAlert className="h-6 w-6" />
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.18em] text-rose-600 dark:text-rose-400">Permanent action</p>
                  <h2 id="delete-user-title" className="mt-1 text-xl font-black text-op-fg">Remove {userToDelete.name}?</h2>
                  <p className="mt-2 text-sm leading-6 text-op-muted">This removes their platform access and cannot be undone. You can cancel if this was selected by mistake.</p>
                </div>
              </div>
              <div className="mt-6 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-3 text-xs font-semibold text-rose-700 dark:text-rose-300">
                All permissions and directory access for this identity will be revoked.
              </div>
              <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <button type="button" onClick={() => setUserToDelete(null)} disabled={deleting} className="rounded-xl border border-op-border px-4 py-2.5 text-sm font-bold text-op-fg transition hover:bg-op-raised disabled:opacity-60 cursor-pointer">
                  Keep user
                </button>
                <button type="button" onClick={confirmDelete} disabled={deleting} className="rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-rose-500/20 transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer">
                  {deleting ? 'Removing...' : 'Remove user'}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </SidebarLayout>
  );
};
