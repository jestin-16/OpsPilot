import React, { useEffect, useState } from 'react';
import { Activity, BellRing, Boxes, FileClock, GitBranch, Plus, RefreshCw, Save, ShieldCheck, Trash2, UsersRound, X } from 'lucide-react';
import { api, type AdminOverview, type AuditLog, type IntegrationSettings, type PlatformSetting } from '../services/api';
import { SidebarLayout } from '../components/SidebarLayout';
import { useConfirm } from '../context/ConfirmContext';
import { errorMessage } from '../services/projectApi';
import { ADMIN_INTEGRATION_PROVIDERS, AdminIntegrationSchema, validationMessage } from '../lib/formValidation';

const PROVIDER_LABELS: Record<typeof ADMIN_INTEGRATION_PROVIDERS[number], string> = {
  GITHUB: 'GitHub',
  GITLAB: 'GitLab',
  BITBUCKET: 'Bitbucket',
  LOG_SOURCE: 'Log source',
  SLACK: 'Slack',
  DISCORD: 'Discord',
  MICROSOFT_TEAMS: 'Microsoft Teams',
  PAGERDUTY: 'PagerDuty',
  WEBHOOK: 'Webhook',
  SENTRY: 'Sentry',
  DATADOG: 'Datadog',
  PROMETHEUS: 'Prometheus',
  GRAFANA: 'Grafana',
  LOKI: 'Grafana Loki',
};

export const AdminGovernance: React.FC = () => {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationSettings[]>([]);
  const [settings, setSettings] = useState<PlatformSetting[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [newIntegration, setNewIntegration] = useState({ name: '', providerType: 'GITHUB', configJson: '', active: true });
  const [settingDrafts, setSettingDrafts] = useState<Record<string, string>>({});
  const { confirm } = useConfirm();

  const load = async () => {
    setLoading(true); setError('');
    try {
      const [summary, audit, connected, platformSettings] = await Promise.all([api.getAdminOverview(), api.getAuditLogs(), api.getAdminIntegrations(), api.getPlatformSettings()]);
      setOverview(summary); setAuditLogs(audit); setIntegrations(connected); setSettings(platformSettings);
    } catch (err) { setError(errorMessage(err, 'Unable to load governance data.')); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);
  const saveIntegration = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving) return;
    const result = AdminIntegrationSchema.safeParse(newIntegration);
    if (!result.success) { setError(validationMessage(result.error)); return; }
    setSaving(true); setError('');
    try { await api.saveAdminIntegration(result.data); setNewIntegration({ name: '', providerType: 'GITHUB', configJson: '', active: true }); await load(); }
    catch (err) { setError(errorMessage(err, 'Unable to save integration.')); }
    finally { setSaving(false); }
  };
  const saveSetting = async (key: string, value: string) => { try { await api.savePlatformSetting(key, value); await load(); } catch (err) { setError(errorMessage(err, 'Unable to save platform setting.')); } };
  const removeIntegration = async (id: number) => { if (!await confirm('Remove this integration?', { isDestructive: true })) return; try { await api.deleteAdminIntegration(id); await load(); } catch (err) { setError(errorMessage(err, 'Unable to remove integration.')); } };


  const cards = overview ? [
    { label: 'Platform users', value: overview.userCount, detail: `${overview.activeUserCount} active accounts`, Icon: UsersRound, tone: 'text-op-accent bg-op-raised border border-op-border' },
    { label: 'Projects', value: overview.projectCount, detail: 'Across all workspaces', Icon: Boxes, tone: 'text-op-accent bg-op-raised border border-op-border' },
    { label: 'Integrations', value: overview.integrationCount, detail: 'Platform connections', Icon: GitBranch, tone: 'text-op-accent bg-op-raised border border-op-border' },
    { label: 'Audit events', value: overview.auditEventCount, detail: 'Recorded platform actions', Icon: FileClock, tone: 'text-op-sage bg-op-raised border border-op-border' },
  ] : [];

  return <SidebarLayout><div className="mx-auto max-w-[1500px] space-y-6 p-5 md:p-8">
    <header className="flex flex-col gap-5 rounded-3xl border border-op-border bg-op-surface p-6 shadow-op-sm md:flex-row md:items-end md:justify-between">
      <div><div className="mb-3 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-op-accent"><ShieldCheck className="h-4 w-4" /> Administrator workspace</div><h1 className="text-3xl font-bold tracking-tight text-op-fg">Platform governance</h1><p className="mt-2 text-sm text-op-muted">Platform-wide activity, integrations, access controls, and notification settings.</p></div>
      <button onClick={load} className="inline-flex items-center justify-center gap-2 rounded-xl border border-op-border bg-op-surface px-4 py-2.5 text-sm font-semibold text-op-fg shadow-op-sm transition hover:bg-op-raised"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />Refresh</button>
    </header>
    {error && <div role="alert" className="flex items-center justify-between rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm font-medium text-rose-700 dark:text-rose-300"><span>{error}</span><button type="button" aria-label="Dismiss error" onClick={() => setError('')}><X className="h-4 w-4" /></button></div>}
    <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{cards.map(({ label, value, detail, Icon, tone }) => <div key={label} className="rounded-2xl border border-op-border bg-op-surface p-5 shadow-op-sm"><div className="flex items-start justify-between"><div><p className="text-xs font-semibold uppercase tracking-wider text-op-muted">{label}</p><p className="mt-2 text-3xl font-bold text-op-fg">{value}</p></div><span className={`grid h-10 w-10 place-items-center rounded-xl ${tone}`}><Icon className="h-5 w-5" /></span></div><p className="mt-3 text-xs font-medium text-op-muted">{detail}</p></div>)}</section>
    <div className="grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
      <section className="overflow-hidden rounded-3xl border border-op-border bg-op-surface shadow-op-sm"><div className="flex items-center justify-between border-b border-op-border px-5 py-4"><div><h2 className="font-bold text-op-fg">Audit activity</h2><p className="mt-1 text-xs text-op-muted">Latest platform governance and project actions</p></div><FileClock className="h-5 w-5 text-op-accent" /></div><div className="max-h-[390px] divide-y divide-op-border overflow-y-auto">{loading ? <p className="p-6 text-sm text-op-muted">Loading activity…</p> : auditLogs.length === 0 ? <p className="p-6 text-sm text-op-muted">No audit activity recorded yet.</p> : auditLogs.map((entry) => <div key={entry.id} className="flex gap-3 px-5 py-4"><span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-op-border bg-op-raised text-op-accent"><Activity className="h-4 w-4" /></span><div className="min-w-0 flex-1"><p className="text-sm font-semibold text-op-fg">{entry.details || entry.action}</p><p className="mt-1 text-xs text-op-muted">{entry.actorName} · {entry.resourceType} · {new Date(entry.timestamp).toLocaleString()}</p></div></div>)}</div></section>
      <section className="rounded-3xl border border-op-border bg-op-surface p-5 shadow-op-sm"><div className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-xl border border-op-border bg-op-raised text-op-accent"><GitBranch className="h-5 w-5" /></span><div><h2 className="font-bold text-op-fg">Integrations</h2><p className="text-xs text-op-muted">Manage connected providers</p></div></div><div className="mt-4 space-y-2">{integrations.map((integration) => <div key={integration.id} className="flex items-center justify-between rounded-xl border border-op-border bg-op-raised px-3 py-2.5"><div><p className="text-sm font-semibold text-op-fg">{integration.name}</p><p className="text-[11px] font-semibold uppercase tracking-wider text-op-muted">{integration.providerType}</p></div><div className="flex items-center gap-1"><span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${integration.active ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'border border-op-border bg-op-surface text-op-muted'}`}>{integration.active ? 'Active' : 'Disabled'}</span><button onClick={() => integration.id && removeIntegration(integration.id)} title="Remove integration" className="rounded-lg p-1.5 text-op-muted hover:bg-rose-500/15 hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button></div></div>)}</div><form onSubmit={saveIntegration} className="mt-4 grid gap-2 border-t border-op-border pt-4"><input required value={newIntegration.name} onChange={(e) => setNewIntegration({ ...newIntegration, name: e.target.value })} placeholder="Integration name" className="rounded-xl border border-op-border bg-op-input px-3 py-2.5 text-sm text-op-fg outline-none focus:border-op-accent" /><textarea value={newIntegration.configJson} onChange={(e) => setNewIntegration({ ...newIntegration, configJson: e.target.value })} placeholder="Configuration JSON (optional)" className="min-h-16 rounded-xl border border-op-border bg-op-input px-3 py-2.5 font-mono text-xs text-op-fg outline-none focus:border-op-accent" /><div className="flex gap-2"><select value={newIntegration.providerType} onChange={(e) => setNewIntegration({ ...newIntegration, providerType: e.target.value })} className="rounded-xl border border-op-border bg-op-input px-3 py-2.5 text-sm font-semibold text-op-fg">{ADMIN_INTEGRATION_PROVIDERS.map((p) => <option key={p} value={p}>{PROVIDER_LABELS[p]}</option>)}</select><button disabled={saving} className="ml-auto inline-flex items-center gap-1 rounded-xl bg-op-accent px-3 py-2.5 text-xs font-semibold text-op-accent-fg disabled:opacity-60"><Plus className="h-4 w-4" />Add</button></div></form></section>
    </div>
    <section className="rounded-3xl border border-op-border bg-op-surface p-5 shadow-op-sm"><div className="flex items-center gap-3"><span className="grid h-9 w-9 place-items-center rounded-xl border border-op-border bg-op-raised text-amber-600 dark:text-amber-400"><BellRing className="h-5 w-5" /></span><div><h2 className="font-bold text-op-fg">Platform notification settings</h2><p className="text-xs text-op-muted">Organization-wide alert preferences</p></div></div><div className="mt-4 grid gap-3 md:grid-cols-2">{settings.length === 0 ? <button type="button" onClick={() => saveSetting('alerts.enabled', 'true')} className="rounded-xl border border-dashed border-op-border px-4 py-4 text-left text-sm font-semibold text-op-accent hover:border-op-accent/40 hover:bg-op-raised">Enable platform alerts</button> : settings.map((setting) => { const isBool = setting.settingValue === 'true' || setting.settingValue === 'false'; const draft = settingDrafts[setting.settingKey] ?? setting.settingValue; return <div key={setting.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-op-border bg-op-raised px-4 py-3"><div className="min-w-0 flex-1"><p className="text-sm font-semibold text-op-fg">{setting.settingKey.replace(/[._]/g, ' ')}</p>{isBool ? <p className="text-xs text-op-muted">Current value: {setting.settingValue}</p> : <input type="text" aria-label={setting.settingKey} value={draft} onChange={(e) => setSettingDrafts((prev) => ({ ...prev, [setting.settingKey]: e.target.value }))} className="mt-1 w-full rounded-lg border border-op-border bg-op-input px-2.5 py-1 text-xs text-op-fg" />}</div><button type="button" aria-label={`Save ${setting.settingKey}`} onClick={() => saveSetting(setting.settingKey, isBool ? (setting.settingValue === 'true' ? 'false' : 'true') : draft)} className="rounded-lg bg-op-surface p-2 text-op-accent shadow-op-sm border border-op-border"><Save className="h-4 w-4" /></button></div>; })}</div></section>
  </div></SidebarLayout>;
};
