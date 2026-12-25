import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { useLatestRequest } from '../hooks/useLatestRequest';
import { SidebarLayout } from '../components/SidebarLayout';
import { useProject } from '../context/ProjectContext';
import { useAuth } from '../context/AuthContext';
import {
  api,
  type Deployment,
  type PipelineRun,
  type LogEntry,
  type IntegrationHealthResponse,
  type PlatformResource,
  type InfrastructureEvent,
  type Alert,
  type Incident,
  type KubernetesClusterOverview,
} from '../services/api';
import type { TimelineEvent } from '../components/Timeline';
import { Button } from '../components/Button';
import { SpecularButton } from '../components/SpecularButton';
import {
  Rocket, Activity, RefreshCw, AlertCircle, Terminal, Plus,
  CheckCircle2, ArrowUpRight, Cpu, Box, Radio, ShieldAlert,
} from 'lucide-react';
import { useNavigate, Link } from 'react-router-dom';
import { errorMessage } from '../services/projectApi';
import { deploymentStatusVariant } from '../lib/deployments';
import { openAiCopilot } from '../lib/copilotEvents';
import { DashboardAtmosphere } from '../components/dashboard/DashboardAtmosphere';
import { InfrastructureConduit } from '../components/dashboard/InfrastructureConduit';
import { LiveTelemetryTicker } from '../components/dashboard/LiveTelemetryTicker';
import { DashboardFilterBar } from '../components/dashboard/DashboardFilterBar';
import { DashboardKpiGrid } from '../components/dashboard/DashboardKpiGrid';
import { DashboardReleasesPanel } from '../components/dashboard/DashboardReleasesPanel';
import { DashboardIssuesPanel } from '../components/dashboard/DashboardIssuesPanel';
import { DashboardActivityPanel, type ActivityFilterTab } from '../components/dashboard/DashboardActivityPanel';
import {
  DashboardClusterCard,
  DashboardIntegrationsCard,
  DashboardSkeleton,
} from '../components/dashboard/DashboardHealthPanels';
import { FixWithAiButton } from '../components/dashboard/FixWithAiButton';
import {
  buildIssueFeed,
  matchesProvider,
  RESOLVED_STATUSES,
  severityStatus,
  matchesSearch,
  matchesSeverity,
  summarizeIncidents,
  summarizePipelines,
  summarizeResources,
} from '../lib/dashboardUtils';

const timelineStatus = (variant: string): 'success' | 'error' | 'warning' =>
  variant === 'success' ? 'success' : variant === 'error' ? 'error' : 'warning';

const AUTO_REFRESH_MS = 30_000;

export const Dashboard: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { projects, projectsError, projectsLoading, currentProjectId, selectProject, refreshProjects } = useProject();


  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [requestError, setRequestError] = useState<string | null>(null);
  const error = [projectsError && 'Could not retrieve projects.', requestError].filter(Boolean).join(' ');
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [pipelines, setPipelines] = useState<PipelineRun[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [health, setHealth] = useState<IntegrationHealthResponse | null>(null);
  const [k8sOverview, setK8sOverview] = useState<KubernetesClusterOverview | null>(null);
  const [resources, setResources] = useState<PlatformResource[]>([]);
  const [events, setEvents] = useState<InfrastructureEvent[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);

  // Filters & view state
  const filterProject = currentProjectId?.toString() ?? 'ALL';
  const [filterProvider, setFilterProvider] = useState('ALL');
  const [filterSeverity, setFilterSeverity] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllDeployments, setShowAllDeployments] = useState(false);
  const [showAllIssues, setShowAllIssues] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [activityFilter, setActivityFilter] = useState<ActivityFilterTab>('ALL');

  const startRequest = useLatestRequest();
  const fetchData = useCallback(async (isRefresh = false) => {
    const isCurrent = startRequest();
    if (isRefresh) {
      setRefreshing(true);
      void refreshProjects();
    } else setLoading(true);
    try {
      const failedRequests: string[] = [];
      const loadOrDefault = async <T,>(label: string, request: Promise<T>, fallback: T): Promise<T> => {
        try {
          return await request;
        } catch {
          failedRequests.push(label);
          return fallback;
        }
      };

      const [
        deploymentsData,
        pipelinesData,
        logsData,
        healthData,
        resourcesData,
        eventsData,
        alertsData,
        incidentsData,
        k8sData,
      ] = await Promise.all([
        loadOrDefault('deployments', api.getAllDeployments(), [] as Deployment[]),
        loadOrDefault('pipelines', api.getPipelineRuns(), [] as PipelineRun[]),
        loadOrDefault('logs', api.getLogs({ limit: 50, providerName: 'ALL' }), [] as LogEntry[]),
        loadOrDefault('integration health', api.getIntegrationHealth(), null),
        loadOrDefault('resources', api.getResources(), [] as PlatformResource[]),
        loadOrDefault('events', api.getEvents(), [] as InfrastructureEvent[]),
        loadOrDefault('alerts', api.getAlerts(), [] as Alert[]),
        loadOrDefault('incidents', api.getIncidents(), [] as Incident[]),
        loadOrDefault('kubernetes overview', api.getKubernetesOverview(), null),
      ]);

      if (!isCurrent()) return;
      setUnavailable(failedRequests);
      setDeployments(deploymentsData);
      setPipelines(pipelinesData);
      setLogs(logsData);
      setHealth(healthData);
      setResources(resourcesData);
      setEvents(eventsData);
      setAlerts(alertsData);
      setIncidents(incidentsData);
      setK8sOverview(k8sData);
      if (!failedRequests.length) setLastSyncedAt(new Date());

      setRequestError(failedRequests.length
        ? `Could not retrieve critical operational data: ${failedRequests.join(', ')}. Use Refresh to try again.`
        : null);
    } catch (err) {
      if (isCurrent()) {
        setRequestError(errorMessage(err, 'Failed to load dashboard data'));
      }
    } finally {
      if (isCurrent()) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [refreshProjects, startRequest]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  // Visibility-aware background auto-refresh (pauses in hidden tabs).
  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        void fetchData(true);
      }
    }, AUTO_REFRESH_MS);

    const handleVisibility = () => {
      if (!document.hidden) {
        void fetchData(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [autoRefresh, fetchData]);

  const projectScopedResources = useMemo(
    () => resources.filter((r) => filterProject === 'ALL' || r.projectId?.toString() === filterProject),
    [resources, filterProject]
  );

  const filteredResources = useMemo(
    () =>
      projectScopedResources.filter((r) => {
        if (!matchesProvider(r.provider, filterProvider)) return false;
        return matchesSearch(searchQuery, r.name, r.provider, r.resourceType, r.environment);
      }),
    [projectScopedResources, filterProvider, searchQuery]
  );

  const resourceSummary = useMemo(
    () => summarizeResources(projectScopedResources, filteredResources),
    [projectScopedResources, filteredResources]
  );

  const scopedDeployments = useMemo(
    () =>
      deployments
        .filter(
          (d) =>
            (filterProject === 'ALL' || d.projectId?.toString() === filterProject) &&
            matchesSearch(searchQuery, d.projectName, d.version, d.environment, d.service, d.status)
        )
        .sort((a, b) => new Date(b.deployedAt).getTime() - new Date(a.deployedAt).getTime()),
    [deployments, filterProject, searchQuery]
  );

  const scopedPipelines = useMemo(
    () =>
      pipelines.filter(
        (p) =>
          (filterProject === 'ALL' || p.project?.id?.toString() === filterProject) &&
          matchesSearch(searchQuery, p.project?.projectName, p.branch, p.workflowName, p.commitMessage, p.status)
      ),
    [pipelines, filterProject, searchQuery]
  );

  const pipelineSummary = useMemo(() => summarizePipelines(scopedPipelines), [scopedPipelines]);

  const scopedIncidents = useMemo(
    () =>
      incidents
        .filter(
          (i) =>
            (filterProject === 'ALL' || i.project?.id?.toString() === filterProject) &&
            matchesSeverity(i.severity, filterSeverity) &&
            matchesSearch(searchQuery, i.title, i.affectedService, i.environment, i.blastRadius, i.status)
        )
        .sort(
          (a, b) =>
            new Date(b.startedAt || b.createdAt).getTime() - new Date(a.startedAt || a.createdAt).getTime()
        ),
    [incidents, filterProject, filterSeverity, searchQuery]
  );

  const incidentSummary = useMemo(() => summarizeIncidents(scopedIncidents), [scopedIncidents]);

  const scopedAlerts = useMemo(
    () =>
      alerts
        .filter(
          (a) =>
            (filterProject === 'ALL' || a.projectId?.toString() === filterProject) &&
            matchesSeverity(a.severity, filterSeverity) &&
            matchesSearch(searchQuery, a.eventType, a.service, a.resource, a.environment, a.message)
        )
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()),
    [alerts, filterProject, filterSeverity, searchQuery]
  );

  const issueFeed = useMemo(
    () => buildIssueFeed(scopedIncidents, scopedAlerts),
    [scopedIncidents, scopedAlerts]
  );

  const scopedEvents = useMemo(
    () =>
      events.filter(
        (e) =>
          (filterProject === 'ALL' || e.projectId?.toString() === filterProject) &&
          matchesProvider(e.provider, filterProvider) &&
          matchesSearch(searchQuery, e.eventType, e.message, e.provider)
      ),
    [events, filterProject, filterProvider, searchQuery]
  );

  const scopedLogs = useMemo(
    () =>
      logs.filter(
        (l) =>
          (filterProject === 'ALL' || l.project?.id?.toString() === filterProject) &&
          matchesProvider(l.providerSource, filterProvider) &&
          matchesSearch(searchQuery, l.message, l.sourceService, l.logLevel)
      ),
    [logs, filterProject, filterProvider, searchQuery]
  );

  const activityFeed = useMemo(() => {
    const allActivities: (TimelineEvent & { rawDate: string; severity: string })[] = [];

    scopedDeployments.forEach((d) => {
      const isFailed = ['error', 'failed', 'failure'].includes((d.status || '').toLowerCase());
      allActivities.push({
        id: `dep-${d.id}`,
        title: `Deployment ${d.status}: ${d.projectName}`,
        description: (
          <div>
            <p className="break-words">
              Version {d.version} to {d.environment}
            </p>
            {isFailed && (
              <FixWithAiButton
                className="mt-2"
                onClick={(e) => {
                  e.stopPropagation();
                  openAiCopilot(
                    `Diagnose failed deployment #${d.id} for project "${d.projectName}" (version ${d.version}, environment ${d.environment}). Correlate error logs and generate remediation steps.`
                  );
                }}
                title="Diagnose deployment failure with AI Copilot"
              />
            )}
          </div>
        ),
        timestamp: new Date(d.deployedAt).toLocaleString(),
        rawDate: d.deployedAt,
        icon: <Rocket className="w-4 h-4" />,
        status: timelineStatus(deploymentStatusVariant(d.status)),
        severity:
          deploymentStatusVariant(d.status) === 'error'
            ? 'CRITICAL'
            : deploymentStatusVariant(d.status) === 'warning'
              ? 'WARNING'
              : 'INFO',
      });
    });

    scopedEvents.forEach((e) => {
      allActivities.push({
        id: `evt-${e.id}`,
        title: `Event: ${e.eventType}`,
        description: e.message || e.eventType,
        timestamp: new Date(e.timestamp).toLocaleString(),
        rawDate: e.timestamp,
        icon: <Activity className="w-4 h-4" />,
        status: severityStatus(e.severity),
        severity: e.severity ?? 'INFO',
      });
    });

    scopedIncidents.forEach((i) => {
      const isOpen = !RESOLVED_STATUSES.has(i.status.toUpperCase());
      allActivities.push({
        id: `inc-${i.id}`,
        title: `Incident [${i.status}]: ${i.title}`,
        description: (
          <div>
            <p className="break-words">
              Severity: {i.severity} · {i.affectedService || 'Platform'}
            </p>
            {isOpen && (
              <FixWithAiButton
                className="mt-2"
                onClick={(e) => {
                  e.stopPropagation();
                  openAiCopilot(
                    `Diagnose Incident #${i.id} [${i.severity}]: "${i.title}". Service: ${i.affectedService || 'Unknown'}. Correlate error logs and generate remediation steps.`
                  );
                }}
                title="Diagnose incident with AI Copilot"
              />
            )}
          </div>
        ),
        timestamp: new Date(i.startedAt || i.createdAt).toLocaleString(),
        rawDate: i.startedAt || i.createdAt,
        icon: <AlertCircle className="w-4 h-4" />,
        status: isOpen ? 'error' : 'success',
        severity: i.severity,
      });
    });

    scopedAlerts.forEach((alert) => {
      allActivities.push({
        id: `alert-${alert.id}`,
        title: `Alert [${alert.status}]: ${alert.eventType}`,
        description: alert.message || alert.service || alert.resource || 'Platform',
        timestamp: new Date(alert.createdAt).toLocaleString(),
        rawDate: alert.createdAt,
        icon: <ShieldAlert className="w-4 h-4" />,
        status: RESOLVED_STATUSES.has(alert.status.toUpperCase()) ? 'success' : severityStatus(alert.severity),
        severity: alert.severity,
      });
    });

    scopedLogs.forEach((l, index) => {
      const isError = ['ERROR', 'FATAL', 'CRITICAL'].includes((l.logLevel || '').toUpperCase());
      allActivities.push({
        id: `log-${l.logId ?? index}-${l.timestamp}`,
        title: `${l.logLevel || 'INFO'}: ${l.sourceService}`,
        description: (
          <div>
            <p className="break-words">{l.message}</p>
            {isError && (
              <FixWithAiButton
                className="mt-2"
                onClick={(e) => {
                  e.stopPropagation();
                  openAiCopilot(
                    `Analyze error log [${l.logLevel}]: "${l.message}". Source: ${l.sourceService || 'telemetry'}. Provide root cause analysis and prescriptive remediation steps.`
                  );
                }}
                title="Diagnose error log with AI Copilot"
              />
            )}
          </div>
        ),
        timestamp: new Date(l.timestamp).toLocaleString(),
        rawDate: l.timestamp,
        icon: <Terminal className="w-4 h-4" />,
        status: severityStatus(l.logLevel),
        severity: l.logLevel,
      });
    });

    return allActivities
      .sort((a, b) => new Date(b.rawDate).getTime() - new Date(a.rawDate).getTime())
      .filter((a) => matchesSeverity(a.severity, filterSeverity));
  }, [scopedDeployments, scopedEvents, scopedIncidents, scopedAlerts, scopedLogs, filterSeverity]);

  const activityCounts = useMemo(() => {
    let depCount = 0;
    let incCount = 0;
    let logCount = 0;
    for (const a of activityFeed) {
      const idStr = String(a.id);
      if (idStr.startsWith('dep-')) depCount++;
      else if (/^(inc|evt|alert)-/.test(idStr)) incCount++;
      else if (idStr.startsWith('log-')) logCount++;
    }
    return {
      ALL: activityFeed.length,
      DEPLOYMENTS: depCount,
      INCIDENTS: incCount,
      LOGS: logCount,
    };
  }, [activityFeed]);

  const filteredActivityFeed = useMemo(() => {
    if (activityFilter === 'ALL') return activityFeed;
    if (activityFilter === 'DEPLOYMENTS') return activityFeed.filter((a) => String(a.id).startsWith('dep-'));
    if (activityFilter === 'INCIDENTS')
      return activityFeed.filter((a) => /^(inc|evt|alert)-/.test(String(a.id)));
    return activityFeed.filter((a) => String(a.id).startsWith('log-'));
  }, [activityFeed, activityFilter]);

  const systemStatus = useMemo((): { active: boolean; reason: string } => {
    // The platform heartbeat must not turn green when the user filters out a problem.
    const summary = summarizeResources(resources, resources);
    if (summary.critical || k8sOverview?.failedPods) return { active: false, reason: 'Critical Issues Detected' };
    if (health?.overallStatus === 'CRITICAL') return { active: false, reason: 'Integrations Critical' };
    if (incidents.some(i => !RESOLVED_STATUSES.has(i.status.toUpperCase())) ||
        alerts.some(a => !RESOLVED_STATUSES.has(a.status.toUpperCase()))) {
      return { active: false, reason: 'Active alerts or incidents' };
    }
    if (error || !health || !k8sOverview) return { active: false, reason: 'Status unavailable' };
    if (k8sOverview.status === 'Disconnected') return { active: false, reason: 'Cluster disconnected' };
    if (health.overallStatus !== 'OPERATIONAL' || summary.warning || summary.healthy < resources.length) {
      return { active: false, reason: 'Operational with Warnings' };
    }
    if (!resources.length && k8sOverview.status === 'Disabled' && !health.integrations.some(i => i.status === 'CONNECTED')) {
      return { active: false, reason: 'No active monitoring' };
    }
    return { active: true, reason: 'All Systems Operational' };
  }, [resources, health, k8sOverview, incidents, alerts, error]);

  const resetFilters = useCallback(() => {
    selectProject(null);
    setFilterProvider('ALL');
    setFilterSeverity('ALL');
    setSearchQuery('');
  }, [selectProject]);

  const toggleDeployments = useCallback(() => setShowAllDeployments((v) => !v), []);
  const toggleIssues = useCallback(() => setShowAllIssues((v) => !v), []);
  const toggleActivity = useCallback(() => setShowAllActivity((v) => !v), []);
  const toggleAutoRefresh = useCallback(() => setAutoRefresh((v) => !v), []);
  const liveOperationsPath = filterProject !== 'ALL' ? `/operations?project=${filterProject}` : '/operations';

  if (loading || projectsLoading) {
    return (
      <SidebarLayout>
        <DashboardSkeleton />
      </SidebarLayout>
    );
  }

  return (
    <SidebarLayout>
      <div className="dashboard-overview">
        {/* 1. Hero Command Center Banner */}
        <div className="dashboard-intro">
          <DashboardAtmosphere />

          <div className="relative z-10 dashboard-intro-content">
            <div className="min-w-0 max-w-3xl">
              <div className="dashboard-eyebrow">SYSTEM CONTROL PLANE · OPSPILOT PLATFORM</div>

              <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-op-fg">
                Dashboard overview
              </h1>
              <p className="mt-2 text-sm text-op-muted leading-relaxed text-pretty wrap-anywhere">
                Welcome back, <span className="font-semibold text-op-fg">{user?.name || 'Engineer'}</span>. Real-time telemetry conduits, sovereign health, and AIOps posture at a glance.
              </p>

              {/* Quick Telemetry & Phase 2 AIOps Chips */}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {k8sOverview?.status === 'Healthy' && (
                  <Link to="/kubernetes" className="dashboard-telemetry">
                    <Cpu className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    <span>{k8sOverview.runningPods} running pods</span>
                    <ArrowUpRight className="w-3 h-3 opacity-70" />
                  </Link>
                )}
                {!unavailable.includes('resources') && <Link to="/docker" className="dashboard-telemetry">
                  <Box className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span>{resourceSummary.providerCounts['DOCKER'] ?? 0} Docker resources</span>
                  <ArrowUpRight className="w-3 h-3 opacity-70" />
                </Link>}
                {!unavailable.includes('deployments') && <div className="dashboard-telemetry">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>{scopedDeployments.length} releases</span>
                </div>}
                <Link to={liveOperationsPath} className="dashboard-telemetry">
                  <Radio className="w-3.5 h-3.5 text-op-sage shrink-0" />
                  <span>SLO, Correlation &amp; Cost</span>
                  <ArrowUpRight className="w-3 h-3 opacity-70" />
                </Link>
                {incidentSummary.openCount > 0 && (
                  <Link to="/incidents" className="dashboard-telemetry">
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    <span>{incidentSummary.openCount} active incidents</span>
                    <ArrowUpRight className="w-3 h-3 opacity-70" />
                  </Link>
                )}
              </div>
            </div>

            <div className="dashboard-intro-controls">
              <LiveTelemetryTicker
                systemStatusText={systemStatus.reason}
                isOperational={systemStatus.active}
                lastSyncedAt={lastSyncedAt}
                autoRefresh={autoRefresh}
                onToggleAutoRefresh={toggleAutoRefresh}
              />

              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  variant="secondary"
                  onClick={() => void fetchData(true)}
                  disabled={refreshing}
                  className="gap-2 shadow-xs"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </Button>
                <SpecularButton
                  size="xs"
                  onClick={() => navigate('/projects/new')}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Project</span>
                </SpecularButton>
              </div>
            </div>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="bg-rose-500/10 text-rose-700 dark:text-rose-300 p-4 rounded-2xl border border-rose-500/20 flex flex-wrap items-center justify-between gap-3 animate-in fade-in"
          >
            <div className="flex items-center gap-3 min-w-0">
              <AlertCircle className="w-5 h-5 shrink-0 text-rose-500" />
              <p className="text-xs sm:text-sm font-medium">{error}</p>
            </div>
            <Button
              variant="secondary"
              onClick={() => void fetchData(true)}
              disabled={refreshing}
              className="py-1 text-xs"
            >
              Retry
            </Button>
          </div>
        )}

        {/* 2. Unified Scope, Search & Resource Filters */}
        <DashboardFilterBar
          projects={projects}
          filterProject={filterProject}
          filterProvider={filterProvider}
          filterSeverity={filterSeverity}
          searchQuery={searchQuery}
          onProjectChange={(id) => selectProject(id === 'ALL' ? null : Number(id))}
          onProviderChange={setFilterProvider}
          onSeverityChange={setFilterSeverity}
          onSearchChange={setSearchQuery}
          onResetFilters={resetFilters}
          filteredResourceCount={filteredResources.length}
          totalResourceCount={projectScopedResources.length}
        />

        {/* 3. Key Metrics KPI Grid */}
        <DashboardKpiGrid
          unavailable={unavailable}
          workloadCount={filteredResources.length}
          resourceSummary={resourceSummary}
          incidentSummary={incidentSummary}
          pipelineSummary={pipelineSummary}
        />

        {/* 4. Primary Operations: Releases & Correlated Issues */}
        <section className="dashboard-primary-grid" aria-label="Recent releases and incidents">
          {unavailable.includes('deployments') ? (
            <p className="dashboard-panel p-6 text-sm text-op-muted">Release data unavailable</p>
          ) : <DashboardReleasesPanel
            deployments={scopedDeployments}
            showAll={showAllDeployments}
            onToggleShowAll={toggleDeployments}
          />}
          <DashboardIssuesPanel
            issues={issueFeed}
            showAll={showAllIssues}
            onToggleShowAll={toggleIssues}
          />
        </section>

        {/* 5. Infrastructure Topology Conduit (scoped by selected project) */}
        {!unavailable.includes('resources') && <InfrastructureConduit
          providerCounts={resourceSummary.providerCounts}
          selectedProvider={filterProvider}
          onSelectProvider={setFilterProvider}
          className="dashboard-topology"
        />}

        {/* 6. Activity, Cluster & Integration Status */}
        <section className="dashboard-secondary-grid" aria-label="Activity and system health">
          <DashboardActivityPanel
            events={filteredActivityFeed}
            counts={activityCounts}
            activeFilter={activityFilter}
            onFilterChange={setActivityFilter}
            showAll={showAllActivity}
            onToggleShowAll={toggleActivity}
          />
          <DashboardClusterCard k8sOverview={k8sOverview} />
          <DashboardIntegrationsCard health={health} />
        </section>
      </div>
    </SidebarLayout>
  );
};
