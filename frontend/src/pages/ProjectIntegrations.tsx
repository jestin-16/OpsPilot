import React, { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Boxes, Cloud, Loader2, PlugZap, Plus, Search, Settings2, Trash2, Zap } from 'lucide-react';
import { SidebarLayout } from '../components/SidebarLayout';
import { useAlert } from '../context/AlertContext';
import { useConfirm } from '../context/ConfirmContext';
import { ErrorBanner, ProjectHeader } from '../components/project/ProjectHeader';
import { IntegrationFormModal } from '../components/project/IntegrationFormModal';
import { IntegrationResourcesModal } from '../components/project/IntegrationResourcesModal';
import {
  AppLogsInstructions,
  WebhookInstructions,
} from '../components/project/IngestInstructions';
import { WEBHOOK_PROVIDERS, webhookModalTitle } from '../lib/urls';
import { StatusPill } from '../components/project/badges';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { useProjectIntegrations, integrationsKey } from '../hooks/useProjectIntegrations';
import { INTEGRATION_CATEGORY_FILTERS, INTEGRATION_TYPES, TYPE_BY_KEY, TYPE_ICONS, type IntegrationTypeDef } from '../lib/integrationTypes';
import { errorMessage, projectApi, type ProjectIntegration } from '../services/projectApi';

type FormState = { def: IntegrationTypeDef; existing?: ProjectIntegration } | null;

const actionBtnCls =
  'inline-flex items-center gap-1 rounded-md border border-op-border bg-op-surface px-2 py-1 text-[11px] font-semibold text-op-muted transition-colors hover:border-op-border-strong hover:text-op-fg';

export const ProjectIntegrations: React.FC = () => {
  const projectId = Number(useParams().id);
  const [search, setSearch] = useSearchParams();
  const { showAlert } = useAlert();
  const { confirm } = useConfirm();
  const queryClient = useQueryClient();
  const { data: integrations = [], isLoading, isError, error, refetch } = useProjectIntegrations(projectId);
  const [form, setForm] = useState<FormState>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [info, setInfo] = useState<ProjectIntegration | null>(null);
  const [resourcesFor, setResourcesFor] = useState<ProjectIntegration | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredTypes = useMemo(() => {
    const filter = INTEGRATION_CATEGORY_FILTERS.find((c) => c.id === selectedCategory);
    const q = searchQuery.trim().toLowerCase();
    return INTEGRATION_TYPES.filter((def) => {
      if (filter && filter.categories.length > 0 && !filter.categories.includes(def.category)) {
        return false;
      }
      if (!q) return true;
      return (
        def.label.toLowerCase().includes(q) ||
        def.description.toLowerCase().includes(q) ||
        def.type.toLowerCase().includes(q)
      );
    });
  }, [selectedCategory, searchQuery]);

  // /projects/:id/integrations?connect=DOCKER opens the connect form directly (used by the overview page).
  const requested = search.get('connect');
  const requestedDef = requested ? TYPE_BY_KEY[requested] : undefined;
  const activeForm: FormState = form ?? (requestedDef ? { def: requestedDef } : null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: integrationsKey(projectId) });
  const closeForm = () => {
    setForm(null);
    if (search.has('connect')) {
      const next = new URLSearchParams(search);
      next.delete('connect');
      setSearch(next, { replace: true });
    }
  };

  const run = async (id: number, action: () => Promise<unknown>, success?: string) => {
    setBusy(id);
    try {
      await action();
      if (success) showAlert(success, 'success');
    } catch (err) {
      showAlert(errorMessage(err, 'Action failed'), 'error');
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const test = (i: ProjectIntegration) =>
    run(i.id, async () => {
      const result = await projectApi.testIntegration(projectId, i.id);
      showAlert(result.statusMessage ?? (result.status === 'CONNECTED' ? 'Connection successful' : 'Connection failed'), result.status === 'CONNECTED' ? 'success' : 'error');
    });

  const disconnect = async (i: ProjectIntegration) => {
    if (!(await confirm(`Disconnect "${i.name}"? Logs already stored are kept, but new ones stop arriving.`, { confirmText: 'Disconnect' }))) return;
    await run(i.id, () => projectApi.disconnectIntegration(projectId, i.id), `${i.name} disconnected`);
  };

  const remove = async (i: ProjectIntegration) => {
    if (!(await confirm(`Delete "${i.name}" and its saved credentials? This cannot be undone.`, { confirmText: 'Delete' }))) return;
    await run(i.id, () => projectApi.deleteIntegration(projectId, i.id), `${i.name} deleted`);
  };

  const known = new Set<string>(INTEGRATION_TYPES.map((t) => t.type));
  const legacy = integrations.filter((i) => !known.has(i.provider));

  return (
    <SidebarLayout>
      <div className="mx-auto max-w-[1400px] space-y-6 p-6 sm:p-8">
        <ProjectHeader projectId={projectId} title="Integrations" subtitle="Connect the systems whose logs you want to watch in this project." />

        {isError && <ErrorBanner message={errorMessage(error, 'Could not load integrations')} onRetry={() => refetch()} />}

        {isLoading ? (
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3" aria-busy="true">
            {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-56 animate-pulse rounded-2xl bg-op-raised" />)}
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Integration categories">
                {INTEGRATION_CATEGORY_FILTERS.map((cat) => {
                  const active = selectedCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSelectedCategory(cat.id)}
                      className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-op-accent bg-op-accent text-op-accent-fg'
                          : 'border-op-border bg-op-surface text-op-muted hover:bg-op-raised hover:text-op-fg'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-op-subtle" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter integrations..."
                  aria-label="Filter integrations"
                  className="w-full rounded-full border border-op-border bg-op-surface py-1.5 pl-8 pr-3 text-xs text-op-fg placeholder:text-op-subtle focus:border-op-accent focus:outline-none"
                />
              </div>
            </div>

            {filteredTypes.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-op-border bg-op-surface p-8 text-center text-sm text-op-muted">
                No integrations match "{searchQuery}".
              </div>
            ) : (
              <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
                {filteredTypes.map((def) => {
                  const Icon = TYPE_ICONS[def.type];
                  const items = integrations.filter((i) => i.provider === def.type);
                  return (
                    <section key={def.type} aria-labelledby={`it-${def.type}`} className="flex flex-col rounded-2xl border border-op-border bg-op-surface p-5 shadow-op-sm">
                      <div className="flex items-start gap-3">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-op-border bg-op-raised text-op-accent"><Icon className="h-5 w-5" /></div>
                        <div className="min-w-0">
                          <h2 id={`it-${def.type}`} className="text-base font-bold text-op-fg">{def.label}</h2>
                          <p className="text-xs font-medium text-op-muted">{def.description}</p>
                        </div>
                      </div>

                      <ul className="mt-4 flex-1 space-y-3">
                        {items.length === 0 && <li className="rounded-lg border border-dashed border-op-border p-3 text-center text-xs font-medium text-op-subtle">Not connected</li>}
                        {items.map((i) => (
                          <li key={i.id} className="rounded-xl border border-op-border bg-op-raised/60 p-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-sm font-bold text-op-fg">{i.name}</span>
                              <StatusPill status={i.status} />
                            </div>
                            {i.lastCheckedAt && <p className="mt-1 text-[11px] text-op-subtle">Checked {new Date(i.lastCheckedAt).toLocaleString()}</p>}
                            <div className="mt-2.5 flex flex-wrap gap-1.5">
                              {busy === i.id ? (
                                <span className="inline-flex items-center gap-1 text-xs font-semibold text-op-muted"><Loader2 className="h-3.5 w-3.5 animate-spin" />Working…</span>
                              ) : (
                                <>
                                  <button type="button" onClick={() => test(i)} className={actionBtnCls}><Zap className="h-3 w-3" />Test</button>
                                  <button type="button" onClick={() => setForm({ def, existing: i })} className={actionBtnCls}><Settings2 className="h-3 w-3" />Configure</button>
                                  {def.type === 'APP_LOGS' && <button type="button" onClick={() => setInfo(i)} className={actionBtnCls}>How to send</button>}
                                  {WEBHOOK_PROVIDERS.has(def.type) && <button type="button" onClick={() => setInfo(i)} className={actionBtnCls}>Webhook</button>}
                                  {def.supportsLogs !== false && def.type !== 'APP_LOGS' && (
                                    <button type="button" onClick={() => setResourcesFor(i)} className={actionBtnCls}><Boxes className="h-3 w-3" />Resources</button>
                                  )}
                                  {i.status !== 'DISCONNECTED' && <button type="button" onClick={() => disconnect(i)} className="inline-flex items-center gap-1 rounded-md border border-op-border bg-op-surface px-2 py-1 text-[11px] font-semibold text-op-muted transition-colors hover:border-amber-400/60 hover:text-amber-600"><PlugZap className="h-3 w-3" />Disconnect</button>}
                                  <button type="button" onClick={() => remove(i)} aria-label={`Delete ${i.name}`} className="inline-flex items-center rounded-md border border-op-border bg-op-surface px-2 py-1 text-[11px] font-semibold text-op-subtle transition-colors hover:border-rose-400/60 hover:text-rose-600"><Trash2 className="h-3 w-3" /></button>
                                  {def.supportsLogs !== false && (
                                    <Link to={`/projects/${projectId}/logs/${i.id}`} className="ml-auto inline-flex items-center rounded-md bg-op-accent px-2.5 py-1 text-[11px] font-semibold text-op-accent-fg transition-opacity hover:opacity-90">View logs</Link>
                                  )}
                                </>
                              )}
                            </div>
                          </li>
                        ))}
                      </ul>

                      <Button variant={items.length === 0 ? 'primary' : 'secondary'} className="mt-4 w-full" onClick={() => setForm({ def })}>
                        <Plus className="mr-1.5 h-4 w-4" />{items.length === 0 ? 'Connect' : 'Add another'}
                      </Button>
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {legacy.length > 0 && (
          <section aria-labelledby="legacy-heading" className="rounded-2xl border border-op-border bg-op-surface p-5 shadow-op-sm">
            <h2 id="legacy-heading" className="flex items-center gap-2 text-sm font-bold text-op-fg"><Cloud className="h-4 w-4 text-op-muted" />Other integrations</h2>
            <ul className="mt-3 divide-y divide-op-border">
              {legacy.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span className="font-semibold text-op-fg">{i.name} <span className="text-xs font-medium text-op-subtle">({i.provider})</span></span>
                  <span className="flex items-center gap-3"><StatusPill status={i.status} /><button onClick={() => remove(i)} aria-label={`Delete ${i.name}`} className="text-op-subtle hover:text-rose-600"><Trash2 className="h-4 w-4" /></button></span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      {activeForm && (
        <IntegrationFormModal projectId={projectId} def={activeForm.def} existing={activeForm.existing} onClose={closeForm} onSaved={() => refresh()} />
      )}

      {info && (
        <Modal
          isOpen
          onClose={() => setInfo(null)}
          title={WEBHOOK_PROVIDERS.has(info.provider) ? webhookModalTitle(info.provider) : 'Send application logs'}
          size="lg"
          footer={<Button onClick={() => setInfo(null)}>Close</Button>}
        >
          {WEBHOOK_PROVIDERS.has(info.provider) ? (
            <WebhookInstructions projectId={projectId} integrationId={info.id} provider={info.provider} urlTitle="Payload URL" />
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-op-muted">Token prefix <code>{info.ingestTokenPrefix}</code>. The full token was shown once when this integration was created.</p>
              <AppLogsInstructions projectId={projectId} prefix={info.ingestTokenPrefix} />
            </div>
          )}
        </Modal>
      )}

      {resourcesFor && (
        <IntegrationResourcesModal
          projectId={projectId}
          integration={resourcesFor}
          onClose={() => setResourcesFor(null)}
        />
      )}
    </SidebarLayout>
  );
};
