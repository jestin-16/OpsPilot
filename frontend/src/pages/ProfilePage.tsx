import React, { useEffect, useState } from 'react';
import { UserRound, Save, Loader2 } from 'lucide-react';
import { SidebarLayout } from '../components/SidebarLayout';
import { api, type User } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { errorMessage } from '../services/projectApi';
import { ProfileSchema, validationMessage } from '../lib/formValidation';

export const ProfilePage: React.FC = () => {
  const { updateUser } = useAuth();
  const [profile, setProfile] = useState<User | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api.getCurrentUser()
      .then((user) => {
        setProfile(user);
        setName(user.name);
        setEmail(user.email);
      })
      .catch((err) => setError(errorMessage(err, 'Failed to load profile')))
      .finally(() => setLoading(false));
  }, []);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const result = ProfileSchema.safeParse({ name, email });
    if (!result.success) { setError(validationMessage(result.error)); setMessage(''); return; }
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const updated = await api.updateCurrentUser(result.data);
      setProfile(updated);
      if (updateUser) {
        updateUser({ id: updated.id, name: updated.name, email: updated.email, roles: updated.roles });
      } else {
        localStorage.setItem('opspilot_user', JSON.stringify(updated));
      }
      setMessage('Profile updated.');
    } catch (err) {
      setError(errorMessage(err, 'Failed to update profile'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <SidebarLayout>
      <div className="p-8 max-w-3xl mx-auto space-y-8 animate-fade-in-up">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-op-sage-soft flex items-center justify-center text-op-sage">
            <UserRound className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-op-fg">My Profile</h1>
            <p className="text-sm font-medium text-op-muted mt-1">Manage your own account details.</p>
          </div>
        </div>

        <div className="rounded-2xl border border-op-border bg-op-surface p-6 shadow-sm">
          {loading ? (
            <div className="flex items-center gap-2 text-sm text-op-muted"><Loader2 className="w-4 h-4 animate-spin" /> Loading profile...</div>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-5">
              <div>
                <label htmlFor="profile-name" className="block text-xs font-bold text-op-muted uppercase tracking-wider mb-2">Full Name</label>
                <input id="profile-name" value={name} onChange={(event) => setName(event.target.value)} required className="w-full px-4 py-3 bg-op-raised border border-op-border rounded-xl text-op-fg text-sm focus:outline-none focus:border-op-accent" />
              </div>
              <div>
                <label htmlFor="profile-email" className="block text-xs font-bold text-op-muted uppercase tracking-wider mb-2">Email Address</label>
                <input id="profile-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} required className="w-full px-4 py-3 bg-op-raised border border-op-border rounded-xl text-op-fg text-sm focus:outline-none focus:border-op-accent" />
              </div>
              <div className="flex flex-wrap gap-3 items-center justify-between pt-4 border-t border-op-border">
                <div className="text-xs font-medium text-op-muted">Role: {profile?.roles.join(', ')}</div>
                <button type="submit" disabled={saving} className="px-4 py-2.5 bg-op-accent hover:bg-op-accent-hover disabled:opacity-50 text-op-accent-fg text-sm font-bold rounded-xl flex items-center gap-2">
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  Save Profile
                </button>
              </div>
              {message && <p role="status" className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">{message}</p>}
              {error && <p role="alert" className="text-sm font-semibold text-rose-600 dark:text-rose-400">{error}</p>}
            </form>
          )}
        </div>
      </div>
    </SidebarLayout>
  );
};
