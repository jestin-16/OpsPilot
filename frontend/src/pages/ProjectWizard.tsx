import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Bell,
  Boxes,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FolderGit2,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  TerminalSquare,
  Zap,
} from 'lucide-react';
import { SidebarLayout } from '../components/SidebarLayout';
import { IntegrationFormModal } from '../components/project/IntegrationFormModal';
import { StatusPill } from '../components/project/badges';
import { useAlert } from '../context/AlertContext';
import { integrationsKey } from '../hooks/useProjectIntegrations';
import { ProjectFieldsSchema, validationMessage } from '../lib/formValidation';
import {
  INTEGRATION_CATEGORY_FILTERS,
  INTEGRATION_TYPES,
  TYPE_BY_KEY,
  TYPE_ICONS,
  type IntegrationTypeDef,
} from '../lib/integrationTypes';
import { api, type Project } from '../services/api';
import { errorMessage, projectApi, type ProjectIntegration } from '../services/projectApi';

type MonitoringKey = 'logs' | 'metrics' | 'events' | 'alerts';
const MONITORING_KEYS: MonitoringKey[] = ['logs', 'metrics', 'events', 'alerts'];

type NotificationKey = 'inApp' | 'email' | 'webhook';
const NOTIFICATION_CHANNELS: Record<NotificationKey, string> = {
  inApp: 'Platform Dashboard',
  email: 'Email Digests',
  webhook: 'External Webhooks',
};

const STEPS = [
  { id: 1, name: 'Info', icon: TerminalSquare },
  { id: 2, name: 'Integrations', icon: Boxes },
  { id: 3, name: 'Test', icon: Activity },
  { id: 4, name: 'Resources', icon: Search },
  { id: 5, name: 'Monitoring', icon: ShieldCheck },
  { id: 6, name: 'Notifications', icon: Bell },
  { id: 7, name: 'Complete', icon: CheckCircle2 },
];

const inputCls =
  'block w-full rounded-xl border border-op-border bg-op-raised px-4 py-3 text-sm font-medium text-op-fg placeholder:text-op-subtle outline-none transition focus:border-op-accent focus:bg-op-surface focus:ring-2 focus:ring-op-accent/20';

const primaryBtnCls =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-op-accent px-6 py-3 text-sm font-semibold text-op-accent-fg shadow-op-sm transition hover:opacity-90 disabled:opacity-60';

const backBtnCls =
  'inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-op-muted transition hover:bg-op-raised hover:text-op-fg';

function providerIcon(provider: string, fallback = TerminalSquare) {
  const def = TYPE_BY_KEY[provider];
  return def ? TYPE_ICONS[def.type] : fallback;
}

function StepHeading({ icon: Icon, title, subtitle }: { icon: typeof TerminalSquare; title: string; subtitle: string }) {
  return (
    <div className="mb-8 flex items-center gap-4 border-b border-op-border pb-6">
      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-op-border bg-op-raised text-op-accent">
        <Icon className="h-6 w-6" />
      </div>
      <div>
        <h2 className="text-xl font-bold text-op-fg">{title}</h2>
        <p className="mt-1 text-sm text-op-muted">{subtitle}</p>
      </div>
    </div>
  );
}

export const ProjectWizard: React.FC = () => {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { projectId } = useParams<{ projectId?: string }>();
  const { showAlert } = useAlert();

  const [step, setStep] = useState(1);
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState('');

  // Step 1
  const [projectName, setProjectName] = useState('');
  const [description, setDescription] = useState('');
  const [repositoryUrl, setRepositoryUrl] = useState('');
  const [environment, setEnvironment] = useState('prod');
  const [submitting1, setSubmitting1] = useState(false);

  // Step 2
  const [integrations, setIntegrations] = useState<ProjectIntegration[]>([]);
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [activeDef, setActiveDef] = useState<IntegrationTypeDef | null>(null);

  // Step 3 (real tests) & Step 4 (real resource discovery)
  const [testingId, setTestingId] = useState<number | 'all' | null>(null);
  const [discoveredMap, setDiscoveredMap] = useState<Record<number, Array<Record<string, unknown>>>>({});
  const [discoverErrors, setDiscoverErrors] = useState<Record<number, string>>({});
  const [discoveringId, setDiscoveringId] = useState<number | 'all' | null>(null);

  // Step 5 & 6
  const [monitoring, setMonitoring] = useState<Record<MonitoringKey, boolean>>({
    logs: true,
    metrics: true,
    events: true,
    alerts: true,
  });
  const [notifications, setNotifications] = useState<Record<NotificationKey, boolean>>({
    inApp: true,
    email: false,
    webhook: false,
  });

  const fetchIntegrations = async (id: number) => {
    try {
      const list = await projectApi.listIntegrations(id);
      setIntegrations(list);
      queryClient.invalidateQueries({ queryKey: integrationsKey(id) });
    } catch (err) {
      showAlert(errorMessage(err, 'Could not load project integrations'), 'error');
    }
  };

  useEffect(() => {
    if (!projectId) return;
    api
      .getProjectById(Number(projectId))
      .then((p) => {
        setProject(p);
        setProjectName(p.projectName);
        setDescription(p.description || '');
        setRepositoryUrl(p.repositoryUrl || '');
        setEnvironment(p.environment || 'prod');
        void fetchIntegrations(p.id);
        setStep((current) => (current === 1 ? 2 : current));
      })
      .catch((err) => setError(`Failed to load project: ${errorMessage(err, 'Unknown error')}`));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const filteredDefs = useMemo(() => {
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

  const discoverableIntegrations = useMemo(
    () =>
      integrations.filter((i) => {
        const def = TYPE_BY_KEY[i.provider];
        return def?.supportsLogs !== false && i.provider !== 'APP_LOGS';
      }),
    [integrations],
  );

  const handleStep1Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting1) return;
    const result = ProjectFieldsSchema.safeParse({ projectName, description, repositoryUrl, environment });
    if (!result.success) {
      setError(validationMessage(result.error));
      return;
    }
    setSubmitting1(true);
    setError('');
    try {
      if (project) {
        await api.updateProject(project.id, result.data);
        setStep(2);
      } else {
        const newProject = await api.createProject(result.data);
        setProject(newProject);
        navigate(`/projects/new/${newProject.id}`, { replace: true });
        setStep(2);
      }
    } catch (err) {
      setError(errorMessage(err, 'Failed to save project'));
    } finally {
      setSubmitting1(false);
    }
  };

  const runTestOne = async (integration: ProjectIntegration) => {
    if (!project) return;
    setTestingId(integration.id);
    try {
      const updated = await projectApi.testIntegration(project.id, integration.id);
      setIntegrations((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      showAlert(
        updated.statusMessage ?? (updated.status === 'CONNECTED' ? `${updated.name} verified` : `${updated.name} failed`),
        updated.status === 'CONNECTED' ? 'success' : 'error',
      );
    } catch (err) {
      showAlert(errorMessage(err, `Could not test ${integration.name}`), 'error');
    } finally {
      setTestingId(null);
    }
  };

  const runTestAll = async () => {
    if (!project || integrations.length === 0) return;
    setTestingId('all');
    try {
      const results = await Promise.all(
        integrations.map((i) => projectApi.testIntegration(project.id, i.id).catch(() => i)),
      );
      setIntegrations(results);
    } finally {
      setTestingId(null);
    }
  };

  const runDiscoverOne = async (integration: ProjectIntegration) => {
    if (!project) return;
    setDiscoveringId(integration.id);
    setDiscoverErrors((prev) => {
      const next = { ...prev };
      delete next[integration.id];
      return next;
    });
    try {
      const items = await projectApi.discover(project.id, integration.id);
      setDiscoveredMap((prev) => ({ ...prev, [integration.id]: Array.isArray(items) ? items : [] }));
    } catch (err) {
      setDiscoverErrors((prev) => ({
        ...prev,
        [integration.id]: errorMessage(err, 'Discovery failed'),
      }));
    } finally {
      setDiscoveringId(null);
    }
  };

  const runDiscoverAll = async () => {
    if (!project || discoverableIntegrations.length === 0) return;
    setDiscoveringId('all');
    try {
      for (const integration of discoverableIntegrations) {
        try {
          const items = await projectApi.discover(project.id, integration.id);
          setDiscoveredMap((prev) => ({ ...prev, [integration.id]: Array.isArray(items) ? items : [] }));
          setDiscoverErrors((prev) => {
            const next = { ...prev };
            delete next[integration.id];
            return next;
          });
        } catch (err) {
          setDiscoverErrors((prev) => ({
            ...prev,
            [integration.id]: errorMessage(err, 'Discovery failed'),
          }));
        }
      }
    } finally {
      setDiscoveringId(null);
    }
  };

  const handleCompleteSetup = async () => {
    if (!project) return;
    try {
      await api.completeProjectSetup(project.id);
      navigate(`/projects/${project.id}`);
    } catch (err) {
      setError(errorMessage(err, 'Failed to complete setup'));
    }
  };

  return (
    <SidebarLayout>
      <div className="mx-auto max-w-[1400px] space-y-6 animate-fade-in-up">
        <header className="relative flex flex-col justify-between gap-5 overflow-hidden rounded-3xl border border-op-border bg-op-surface p-6 shadow-op-sm md:flex-row md:items-end md:p-9">
          <div className="pointer-events-none absolute -right-8 -top-8 opacity-[0.06]">
            <FolderGit2 className="h-56 w-56 -rotate-12 text-op-fg" />
          </div>
          <div className="relative z-10">
            <div className="mb-2.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.2em] text-op-accent">
              <Plus className="h-3.5 w-3.5" /> Project Onboarding
            </div>
            <h1 className="text-3xl font-bold tracking-tight text-op-fg md:text-4xl">Add New Project</h1>
            <p className="mt-2.5 max-w-2xl text-sm leading-relaxed text-op-muted">
              Set up a new workspace to orchestrate deployments, monitor logs, and connect infrastructure across all supported providers.
            </p>
          </div>
        </header>

        {/* Progress Tracker */}
        <div className="rounded-2xl border border-op-border bg-op-surface p-5 shadow-op-sm md:p-6">
          <div className="relative flex items-center justify-between">
            <div className="absolute left-0 top-1/2 h-1 w-full -translate-y-1/2 rounded-full bg-op-raised" />
            <div
              className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-op-accent transition-all duration-500 ease-out"
              style={{ width: `${((step - 1) / (STEPS.length - 1)) * 100}%` }}
            />

            {STEPS.map((s) => {
              const isCompleted = step > s.id;
              const isCurrent = step === s.id;
              const StepIcon = s.icon;
              return (
                <div key={s.id} className="relative z-10 flex flex-col items-center gap-2">
                  <div
                    className={`flex h-7 w-7 sm:h-9 sm:w-9 items-center justify-center rounded-full border-2 transition-all duration-300 ${
                      isCompleted
                        ? 'border-op-accent bg-op-accent text-op-accent-fg'
                        : isCurrent
                          ? 'scale-110 border-op-accent bg-op-surface text-op-accent shadow-op-sm'
                          : 'border-op-border bg-op-surface text-op-subtle'
                    }`}
                  >
                    <StepIcon className="h-4 w-4" />
                  </div>
                  <span
                    className={`hidden text-[11px] font-semibold uppercase tracking-wider @min-[810px]:block ${
                      isCurrent || isCompleted ? 'text-op-fg' : 'text-op-subtle'
                    }`}
                  >
                    {s.name}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-center gap-3 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-5 py-4 text-sm font-medium text-rose-700 dark:text-rose-300"
          >
            <ShieldCheck className="h-5 w-5 shrink-0" />
            <p>{error}</p>
          </div>
        )}

        <div className="rounded-3xl border border-op-border bg-op-surface shadow-op-sm">
          {/* Step 1: Project Information */}
          {step === 1 && (
            <div className="p-6 md:p-10">
              <StepHeading
                icon={TerminalSquare}
                title="Project Details"
                subtitle="Define the basic identity and target environment of this workspace."
              />

              <form onSubmit={handleStep1Submit} noValidate className="max-w-3xl space-y-5">
                <div>
                  <label htmlFor="wizard-project-name" className="mb-2 block text-sm font-semibold text-op-fg">
                    Project Name <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="wizard-project-name"
                    required
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    className={inputCls}
                    placeholder="e.g. Analytics Engine"
                  />
                </div>
                <div>
                  <label htmlFor="wizard-project-desc" className="mb-2 block text-sm font-semibold text-op-fg">
                    Description
                  </label>
                  <textarea
                    id="wizard-project-desc"
                    rows={3}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className={inputCls}
                    placeholder="Briefly describe the purpose of this project..."
                  />
                </div>
                <div>
                  <label htmlFor="wizard-project-repo" className="mb-2 block text-sm font-semibold text-op-fg">
                    Repository URL
                  </label>
                  <input
                    id="wizard-project-repo"
                    type="url"
                    value={repositoryUrl}
                    onChange={(e) => setRepositoryUrl(e.target.value)}
                    className={inputCls}
                    placeholder="https://github.com/org/repo"
                  />
                </div>
                <div>
                  <label htmlFor="wizard-project-env" className="mb-2 block text-sm font-semibold text-op-fg">
                    Target Environment
                  </label>
                  <select
                    id="wizard-project-env"
                    value={environment}
                    onChange={(e) => setEnvironment(e.target.value)}
                    className={inputCls}
                  >
                    <option value="prod">Production - Live workloads</option>
                    <option value="staging">Staging - Pre-release validation</option>
                    <option value="dev">Development - Internal testing</option>
                  </select>
                </div>

                <div className="pt-4">
                  <button type="submit" disabled={submitting1} className={`${primaryBtnCls} w-full md:w-auto`}>
                    {submitting1 ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save & Continue'}
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Step 2: Connect Integrations (full 24-provider catalog with typed modal) */}
          {step === 2 && (
            <div className="p-6 md:p-10">
              <StepHeading
                icon={Boxes}
                title="Connect Integrations"
                subtitle="Link telemetry sources, code repositories, databases, and alert channels."
              />

              <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Wizard integration categories">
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
                    aria-label="Filter wizard integrations"
                    className="w-full rounded-full border border-op-border bg-op-raised py-1.5 pl-8 pr-3 text-xs text-op-fg placeholder:text-op-subtle focus:border-op-accent focus:bg-op-surface focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 @min-[620px]:grid-cols-2 @min-[980px]:grid-cols-3">
                {filteredDefs.map((def) => {
                  const connectedCount = integrations.filter((i) => i.provider === def.type).length;
                  const Icon = TYPE_ICONS[def.type];
                  return (
                    <div
                      key={def.type}
                      className={`flex flex-col justify-between rounded-2xl border p-5 transition-all ${
                        connectedCount > 0
                          ? 'border-emerald-500/30 bg-emerald-500/5'
                          : 'border-op-border bg-op-surface hover:border-op-border-strong'
                      }`}
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="inline-flex rounded-xl border border-op-border bg-op-raised p-2.5 text-op-accent">
                            <Icon className="h-5 w-5" />
                          </div>
                          {connectedCount > 0 && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" /> {connectedCount} connected
                            </span>
                          )}
                        </div>
                        <h3 className="mt-3 text-sm font-bold text-op-fg">{def.label}</h3>
                        <p className="mt-1 text-xs text-op-muted">{def.description}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveDef(def)}
                        className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-op-border bg-op-surface px-3 py-2 text-xs font-semibold text-op-fg transition hover:border-op-accent hover:bg-op-raised"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        {connectedCount > 0 ? 'Add another' : 'Connect'}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="mt-10 flex flex-wrap gap-3 items-center justify-between border-t border-op-border pt-6">
                <button type="button" onClick={() => setStep(1)} className={backBtnCls}>
                  <ChevronLeft className="h-4 w-4" /> Back
                </button>
                <button type="button" onClick={() => setStep(3)} className={primaryBtnCls}>
                  Next Step <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* Step 3: Live Connectivity Test */}
          {step === 3 && (
            <div className="p-6 md:p-10">
              <div className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-op-border pb-6">
                <div className="flex items-center gap-4">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-op-border bg-op-raised text-op-accent">
                    <Activity className="h-6 w-6" />
                  </div>
                  <div>
                    <h2 className="text-xl font-bold text-op-fg">Test Connections</h2>
                    <p className="mt-1 text-sm text-op-muted">
                      Verify live connectivity and credentials for your configured providers.
                    </p>
                  </div>
                </div>
                {integrations.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void runTestAll()}
                    disabled={testingId !== null}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-op-border bg-op-surface px-3.5 py-2 text-xs font-semibold text-op-fg hover:bg-op-raised disabled:opacity-60"
                  >
                    {testingId === 'all' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
                    Test all
                  </button>
                )}
              </div>

              <div className="max-w-3xl space-y-3">
                {integrations.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-op-border bg-op-raised p-8 text-center text-sm text-op-muted">
                    No integrations connected yet. Go back to Step 2 or continue to configure monitoring and alerts.
                  </div>
                ) : (
                  integrations.map((integration) => {
                    const Icon = providerIcon(integration.provider, TerminalSquare);
                    const busy = testingId === integration.id || testingId === 'all';
                    return (
                      <div
                        key={integration.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-op-border bg-op-surface p-4 shadow-op-sm"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-op-border bg-op-raised text-op-accent">
                            <Icon className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-op-fg">{integration.name}</p>
                            {integration.statusMessage && (
                              <p className="truncate text-xs text-op-muted">{integration.statusMessage}</p>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <StatusPill status={integration.status} />
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void runTestOne(integration)}
                            className="inline-flex items-center gap-1 rounded-lg border border-op-border bg-op-surface px-2.5 py-1.5 text-xs font-semibold text-op-fg hover:bg-op-raised disabled:opacity-60"
                          >
                            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
                            Test
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="mt-10 flex flex-wrap gap-3 items-center justify-between border-t border-op-border pt-6">
                <button type="button" onClick={() => setStep(2)} className={backBtnCls}>
                  <ChevronLeft className="h-4 w-4" /> Back
                </button>
                <button type="button" onClick={() => setStep(4)} className={primaryBtnCls}>
                  Next Step <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* Step 4: Live Resource Discovery */}
          {step === 4 && (
            <div className="p-6 md:p-10">
              <div className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-op-border pb-6">
                <div className="flex items-center gap-4">
                  <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-op-border bg-op-raised text-op-accent">
                    <Search className="h-6 w-6" />
                  </div>
                  <div>
                    <h2 className="text-xl font-bold text-op-fg">Resource Discovery</h2>
                    <p className="mt-1 text-sm text-op-muted">
                      Discover containers, clusters, services, issues, or databases from connected providers.
                    </p>
                  </div>
                </div>
                {discoverableIntegrations.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void runDiscoverAll()}
                    disabled={discoveringId !== null}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-op-border bg-op-surface px-3.5 py-2 text-xs font-semibold text-op-fg hover:bg-op-raised disabled:opacity-60"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${discoveringId === 'all' ? 'animate-spin' : ''}`} />
                    Discover all
                  </button>
                )}
              </div>

              {discoverableIntegrations.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-op-border bg-op-raised p-8 text-center text-sm text-op-muted">
                  No discoverable telemetry integrations connected yet. You can continue to set up monitoring and alerts.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {discoverableIntegrations.map((integration) => {
                    const Icon = providerIcon(integration.provider, Boxes);
                    const items = discoveredMap[integration.id];
                    const err = discoverErrors[integration.id];
                    const busy = discoveringId === integration.id || discoveringId === 'all';
                    return (
                      <div key={integration.id} className="rounded-2xl border border-op-border bg-op-surface p-5 shadow-op-sm">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-op-border bg-op-raised text-op-accent">
                              <Icon className="h-4 w-4" />
                            </div>
                            <div className="min-w-0">
                              <h3 className="truncate text-sm font-bold text-op-fg">{integration.name}</h3>
                              <span className="text-[11px] font-medium text-op-muted">
                                {TYPE_BY_KEY[integration.provider]?.label ?? integration.provider}
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void runDiscoverOne(integration)}
                            className="inline-flex items-center gap-1 rounded-lg border border-op-border bg-op-surface px-2.5 py-1.5 text-xs font-semibold text-op-fg hover:bg-op-raised disabled:opacity-60"
                          >
                            <RefreshCw className={`h-3 w-3 ${busy ? 'animate-spin' : ''}`} />
                            Discover
                          </button>
                        </div>

                        <div className="mt-4">
                          {err ? (
                            <p className="text-xs text-rose-600 dark:text-rose-400">{err}</p>
                          ) : items === undefined ? (
                            <p className="text-xs text-op-subtle">Click Discover to inspect live resources.</p>
                          ) : items.length === 0 ? (
                            <p className="text-xs text-op-muted">0 resources returned.</p>
                          ) : (
                            <ul className="space-y-1.5">
                              {items.slice(0, 6).map((item, idx) => (
                                <li
                                  key={String(item.id ?? item.name ?? idx)}
                                  className="flex items-center justify-between rounded-lg border border-op-border bg-op-raised px-2.5 py-1.5 text-xs"
                                >
                                  <span className="truncate font-medium text-op-fg">
                                    {String(item.name ?? item.title ?? item.id ?? `Resource ${idx + 1}`)}
                                  </span>
                                  {Boolean(item.status ?? item.health ?? item.level ?? item.type) && (
                                    <span className="ml-2 shrink-0 font-mono text-[10px] uppercase text-op-muted">
                                      {String(item.status ?? item.health ?? item.level ?? item.type)}
                                    </span>
                                  )}
                                </li>
                              ))}
                              {items.length > 6 && (
                                <li className="text-[11px] text-op-muted">+{items.length - 6} more discovered</li>
                              )}
                            </ul>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="mt-10 flex flex-wrap gap-3 items-center justify-between border-t border-op-border pt-6">
                <button type="button" onClick={() => setStep(3)} className={backBtnCls}>
                  <ChevronLeft className="h-4 w-4" /> Back
                </button>
                <button type="button" onClick={() => setStep(5)} className={primaryBtnCls}>
                  Next Step <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* Step 5: Monitoring Configuration */}
          {step === 5 && (
            <div className="p-6 md:p-10">
              <StepHeading
                icon={ShieldCheck}
                title="Telemetry & Signals"
                subtitle="Select which telemetry data pipelines to ingest and analyze."
              />

              <div className="max-w-3xl space-y-3">
                {MONITORING_KEYS.map((key) => (
                  <label
                    key={key}
                    className={`flex cursor-pointer items-start gap-4 rounded-2xl border p-5 transition ${
                      monitoring[key]
                        ? 'border-op-accent bg-op-raised'
                        : 'border-op-border bg-op-surface hover:bg-op-raised/60'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={monitoring[key]}
                      onChange={(e) => setMonitoring({ ...monitoring, [key]: e.target.checked })}
                      className="mt-1 h-4 w-4 rounded border-op-border accent-op-accent"
                    />
                    <div>
                      <h3 className="text-sm font-bold capitalize text-op-fg">{key} Pipeline</h3>
                      <p className="mt-0.5 text-xs text-op-muted">Ingest, index, and analyze {key} data continuously.</p>
                    </div>
                  </label>
                ))}
              </div>

              <div className="mt-10 flex flex-wrap gap-3 items-center justify-between border-t border-op-border pt-6">
                <button type="button" onClick={() => setStep(4)} className={backBtnCls}>
                  <ChevronLeft className="h-4 w-4" /> Back
                </button>
                <button type="button" onClick={() => setStep(6)} className={primaryBtnCls}>
                  Next Step <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* Step 6: Notification Policy */}
          {step === 6 && (
            <div className="p-6 md:p-10">
              <StepHeading
                icon={Bell}
                title="Notification Channels"
                subtitle="Route operational alerts and workflow updates to your team."
              />

              <div className="max-w-3xl space-y-3">
                {(Object.entries(NOTIFICATION_CHANNELS) as [NotificationKey, string][]).map(([key, label]) => (
                  <label
                    key={key}
                    className={`flex cursor-pointer items-start gap-4 rounded-2xl border p-5 transition ${
                      notifications[key]
                        ? 'border-op-accent bg-op-raised'
                        : 'border-op-border bg-op-surface hover:bg-op-raised/60'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={notifications[key]}
                      onChange={(e) => setNotifications({ ...notifications, [key]: e.target.checked })}
                      className="mt-1 h-4 w-4 rounded border-op-border accent-op-accent"
                    />
                    <div>
                      <h3 className="text-sm font-bold text-op-fg">{label}</h3>
                      <p className="mt-0.5 text-xs text-op-muted">Enable automated routing for critical events.</p>
                    </div>
                  </label>
                ))}
              </div>

              <div className="mt-10 flex flex-wrap gap-3 items-center justify-between border-t border-op-border pt-6">
                <button type="button" onClick={() => setStep(5)} className={backBtnCls}>
                  <ChevronLeft className="h-4 w-4" /> Back
                </button>
                <button type="button" onClick={() => setStep(7)} className={primaryBtnCls}>
                  Review Summary <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {/* Step 7: Complete */}
          {step === 7 && (
            <div className="p-6 text-center md:p-14">
              <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-full border border-emerald-500/30 bg-emerald-500/10 text-op-sage">
                <ShieldCheck className="h-10 w-10" />
              </div>
              <h2 className="text-3xl font-bold text-op-fg">Workspace Ready</h2>
              <p className="mx-auto mt-3 max-w-lg text-sm leading-relaxed text-op-muted">
                <span className="font-semibold text-op-fg">"{projectName}"</span> is configured and ready in your control plane.
              </p>

              <div className="mx-auto mt-8 max-w-lg overflow-hidden rounded-2xl border border-op-border bg-op-raised text-left">
                <div className="border-b border-op-border bg-op-surface px-5 py-3.5">
                  <h3 className="text-xs font-semibold uppercase tracking-widest text-op-subtle">Setup Summary</h3>
                </div>
                <div className="divide-y divide-op-border p-5 text-sm">
                  <div className="flex items-center justify-between py-2.5">
                    <span className="text-op-muted">Target Environment</span>
                    <span className="rounded-full border border-op-border bg-op-surface px-3 py-0.5 text-xs font-semibold uppercase text-op-fg">
                      {environment}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2.5">
                    <span className="text-op-muted">Active Integrations</span>
                    <span className="font-semibold text-op-fg">{integrations.length} Connected</span>
                  </div>
                  <div className="flex items-center justify-between py-2.5">
                    <span className="text-op-muted">Monitoring Pipelines</span>
                    <span className="font-semibold text-op-fg">
                      {Object.values(monitoring).filter(Boolean).length} Enabled
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2.5">
                    <span className="text-op-muted">Notification Rules</span>
                    <span className="font-semibold text-op-fg">
                      {Object.values(notifications).filter(Boolean).length} Active Channels
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-8 flex items-center justify-center gap-4">
                <button type="button" onClick={() => setStep(6)} className={backBtnCls}>
                  <ChevronLeft className="h-4 w-4" /> Go Back
                </button>
                <button type="button" onClick={handleCompleteSetup} className={primaryBtnCls}>
                  Launch Control Plane
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {activeDef && project && (
        <IntegrationFormModal
          projectId={project.id}
          def={activeDef}
          onClose={() => setActiveDef(null)}
          onSaved={() => void fetchIntegrations(project.id)}
        />
      )}
    </SidebarLayout>
  );
};
