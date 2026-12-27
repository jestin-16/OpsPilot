import React, { useCallback, useEffect, useState } from 'react';
import { SidebarLayout } from '../components/SidebarLayout';
import { useAuth } from '../context/AuthContext';
import { api, type PlatformUser } from '../services/api';
import { hasRole, isAdmin } from '../utils/roles';
import { Shield, Key, Users, Check, ShieldAlert, Clock, Mail } from 'lucide-react';
import { useConfirm } from '../context/ConfirmContext';

/** The backend treats a missing flag as active (only an explicit false disables an account). */
const isActiveUser = (u: PlatformUser) => u.isActive !== false;

export const SecuritySettings: React.FC = () => {
  const { user } = useAuth();
  const [users, setUsers] = useState<PlatformUser[]>([]);
  const [error, setError] = useState('');
  const [busyUserId, setBusyUserId] = useState<number | null>(null);
  const { confirm } = useConfirm();

  const isUserAdmin = isAdmin(user?.roles);

  const fetchUsers = useCallback(async () => {
    if (!isUserAdmin) return;
    try {
      const data = await api.getAllUsers();
      setUsers(data);
      setError('');
    } catch {
      setError('Could not load user directory.');
    }
  }, [isUserAdmin]);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  const handleToggleStatus = async (id: number, active: boolean) => {
    if (busyUserId !== null) return;
    setBusyUserId(id);
    try {
      await api.setUserStatus(id, active);
      await fetchUsers();
    } catch {
      setError('Could not update user status.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleRoleChange = async (id: number, roles: string[]) => {
    if (busyUserId !== null) return;
    setBusyUserId(id);
    try {
      await api.updateUserRoles(id, roles);
      await fetchUsers();
    } catch {
      setError('Could not update user role.');
    } finally {
      setBusyUserId(null);
    }
  };

  return (
    <SidebarLayout>
      <div className="p-8 max-w-7xl mx-auto space-y-8">
        
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-op-fg flex items-center gap-3">
            <Shield className="w-8 h-8 text-op-accent" /> Security &amp; Access Management
          </h1>
          <p className="text-op-muted mt-2">Manage authentication methods, RBAC policies, and user accounts.</p>
        </div>

        {error && (
          <div role="alert" className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {/* Security Summary Cards */}
        <div className="grid grid-cols-1 @min-[900px]:grid-cols-3 gap-6">
          <div className="bg-op-surface border border-op-border rounded-xl p-6 shadow-sm">
            <div className="flex items-center gap-4 mb-4">
              <div className="w-12 h-12 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 rounded-lg flex items-center justify-center shrink-0">
                <Key className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-bold text-op-fg">Authentication</h3>
                <p className="text-sm text-op-muted">Active strategies</p>
              </div>
            </div>
            <ul className="space-y-2 text-sm text-op-muted">
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-emerald-500" /> JWT Bearer Tokens</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-emerald-500" /> HttpOnly Refresh Cookie Rotation</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-emerald-500" /> Google OAuth SSO</li>
            </ul>
          </div>

          <div className="bg-op-surface border border-op-border rounded-xl p-6 shadow-sm">
            <div className="flex items-center gap-4 mb-4">
              <div className="w-12 h-12 bg-op-accent/20 text-op-accent rounded-lg flex items-center justify-center shrink-0">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-bold text-op-fg">RBAC Roles</h3>
                <p className="text-sm text-op-muted">System permissions</p>
              </div>
            </div>
            <ul className="space-y-2 text-sm text-op-muted">
              <li className="flex items-center justify-between">
                <span>Administrator</span> <span className="text-xs bg-rose-500/15 text-rose-700 dark:text-rose-300 px-2 py-0.5 rounded">Full</span>
              </li>
              <li className="flex items-center justify-between">
                <span>DevOps Engineer</span> <span className="text-xs bg-amber-500/15 text-amber-700 dark:text-amber-300 px-2 py-0.5 rounded">Elevated</span>
              </li>
              <li className="flex items-center justify-between">
                <span>Developer</span> <span className="text-xs bg-blue-500/15 text-blue-700 dark:text-blue-300 px-2 py-0.5 rounded">Standard</span>
              </li>
            </ul>
          </div>

          <div className="bg-op-surface border border-op-border rounded-xl p-6 shadow-sm">
            <div className="flex items-center gap-4 mb-4">
              <div className="w-12 h-12 bg-blue-500/15 text-blue-700 dark:text-blue-300 rounded-lg flex items-center justify-center shrink-0">
                <Users className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-bold text-op-fg">User Management</h3>
                <p className="text-sm text-op-muted">Access control</p>
              </div>
            </div>
            {isUserAdmin ? (
              <p className="text-sm text-op-muted leading-relaxed">
                You have Administrative privileges. You can manage roles and revoke active access below.
              </p>
            ) : (
              <p className="text-sm text-rose-700 dark:text-rose-300 leading-relaxed font-medium bg-rose-500/10 p-3 rounded-lg border border-rose-500/30">
                You do not have permission to modify roles or manage users. Contact an Administrator.
              </p>
            )}
          </div>
        </div>

        {/* User Management Section */}
        {isUserAdmin && (
          <div className="bg-op-surface border border-op-border rounded-xl shadow-sm overflow-hidden">
            <div className="p-6 border-b border-op-border bg-op-raised">
              <h2 className="text-lg font-bold text-op-fg">Directory &amp; Access Control</h2>
            </div>
            
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-op-raised/60 border-b border-op-border text-xs uppercase tracking-wider text-op-muted">
                    <th className="p-4 font-bold">User</th>
                    <th className="p-4 font-bold">Status</th>
                    <th className="p-4 font-bold">Roles</th>
                    <th className="p-4 font-bold">Created Date</th>
                    <th className="p-4 font-bold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-op-border">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-op-raised/50 transition-colors">
                      <td className="p-4">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-op-accent/20 flex items-center justify-center text-op-accent font-bold">
                            {u.name.charAt(0)}
                          </div>
                          <div>
                            <div className="font-bold text-op-fg">{u.name}</div>
                            <div className="text-xs text-op-muted flex items-center gap-1"><Mail className="w-3 h-3"/> {u.email}</div>
                          </div>
                        </div>
                      </td>
                      <td className="p-4">
                        <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${isActiveUser(u) ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-op-raised text-op-muted border border-op-border'}`}>
                          {isActiveUser(u) ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="p-4">
                        <div className="flex flex-wrap gap-1">
                          {u.roles.map((r: string) => (
                            <span key={r} className="px-2 py-0.5 bg-op-accent/10 border border-op-accent/20 text-op-accent rounded text-xs font-medium">
                              {r.replace('ROLE_', '')}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="p-4">
                        <div className="text-sm text-op-muted flex items-center gap-2">
                          <Clock className="w-4 h-4 text-op-subtle" />
                          {new Date(u.createdAt).toLocaleDateString()}
                        </div>
                      </td>
                      <td className="p-4 text-right whitespace-nowrap">
                        <select 
                          aria-label={`Role for ${u.name}`}
                          disabled={busyUserId === u.id}
                          className="text-sm bg-op-raised text-op-fg border border-op-border rounded px-2 py-1 outline-none focus:border-op-accent disabled:opacity-50"
                          value={hasRole(u.roles, 'ADMIN') ? 'ADMIN' : (hasRole(u.roles, 'DEVOPS') ? 'DEVOPS' : 'DEVELOPER')}
                          onChange={async (e) => {
                            const newRole = e.target.value;
                            if (await confirm(`Change role for ${u.name} to ${newRole}?`, { confirmText: 'Change Role' })) {
                              handleRoleChange(u.id, [newRole]);
                            }
                          }}
                        >
                          <option value="DEVELOPER">Developer</option>
                          <option value="DEVOPS">DevOps</option>
                          <option value="ADMIN">Admin</option>
                        </select>
                        <button
                          type="button"
                          disabled={busyUserId === u.id}
                          onClick={async () => {
                            if (await confirm(`Toggle access for ${u.name}?`, { isDestructive: isActiveUser(u), confirmText: isActiveUser(u) ? 'Revoke Access' : 'Restore Access' })) {
                              handleToggleStatus(u.id, !isActiveUser(u));
                            }
                          }}
                          className={`ml-2 px-3 py-1 text-xs font-bold rounded disabled:opacity-50 ${isActiveUser(u) ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 hover:bg-rose-500/25' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/25'}`}
                        >
                          {isActiveUser(u) ? 'Revoke Access' : 'Restore Access'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </SidebarLayout>
  );
};
