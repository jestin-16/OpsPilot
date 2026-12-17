import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { SidebarLayout } from '../components/SidebarLayout';
import { useAuth } from '../context/AuthContext';
import {
  api,
  type Project,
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

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const [projects, setProjects] = useState<Project[]>([]);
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
  const [filterProject, setFilterProject] = useState('ALL');
  const [filterProvider, setFilterProvider] = useState('ALL');
  const [filterSeverity, setFilterSeverity] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllDeployments, setShowAllDeployments] = useState(false);
  const [showAllIssues, setShowAllIssues] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [activityFilter, setActivityFilter] = useState<ActivityFilterTab>('ALL');

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const fetchData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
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
        projectsData,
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
        loadOrDefault('projects', api.getProjects(), [] as Project[]),
        loadOrDefault('deployments', api.getAllDeployments(), [] as Deployment[]),
        loadOrDefault('pipelines', api.getPipelineRuns(), [] as PipelineRun[]),
        loadOrDefault('logs', api.getLogs({ limit: 50 }), [] as LogEntry[]),
        loadOrDefault('integration health', api.getIntegrationHealth(), null),
        loadOrDefault('resources', api.getResources(), [] as PlatformResource[]),
        loadOrDefault('events', api.getEvents(), [] as InfrastructureEvent[]),
        loadOrDefault('alerts', api.getAlerts(), [] as Alert[]),
        loadOrDefault('incidents', api.getIncidents(), [] as Incident[]),
        loadOrDefault('kubernetes overview', api.getKubernetesOverview(), null),
      ]);

      if (!isMountedRef.current) return;

      setProjects(projectsData);
      setDeployments(deploymentsData);
      setPipelines(pipelinesData);
      setLogs(logsData);
      setHealth(healthData);
      setResources(resourcesData);
      setEvents(eventsData);
      setAlerts(alertsData);
      setIncidents(incidentsData);
      setK8sOverview(k8sData);
      setLastSyncedAt(new Date());

      const criticalFailures = failedRequests.filter((f) => f === 'projects' || f === 'deployments');
      if (criticalFailures.length > 0) {
        setError(
          `Could not retrieve critical operational data: ${criticalFailures.join(', ')}. Use Refresh to try again.`
        );
      }
    } catch (err) {
      if (isMountedRef.current) {
        setError(errorMessage(err, 'Failed to load dashboard data'));
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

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
        if (filterProvider !== 'ALL' && r.provider !== filterProvider) return false;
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
          (filterProvider === 'ALL' || e.provider === filterProvider) &&
          matchesSearch(searchQuery, e.eventType, e.message, e.provider)
      ),
    [events, filterProject, filterProvider, searchQuery]
  );

  const scopedLogs = useMemo(
    () =>
      logs.filter(
        (l) =>
          (filterProject === 'ALL' || l.project?.id?.toString() === filterProject) &&
          (filterProvider === 'ALL' || l.providerSource === filterProvider) &&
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
        description: errorMessage(e, `Provider: ${e.provider}`),
        timestamp: new Date(e.timestamp).toLocaleString(),
        rawDate: e.timestamp,
        icon: <Activity className="w-4 h-4" />,
        status:
          e.severity === 'CRITICAL' || e.severity === 'ERROR'
            ? 'error'
            : e.severity === 'WARNING'
              ? 'warning'
              : 'success',
        severity: e.severity ?? 'INFO',
      });
    });

    scopedIncidents.forEach((i) => {
      const isOpen = ['OPEN', 'INVESTIGATING'].includes((i.status || '').toUpperCase());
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
        status: i.status === 'OPEN' ? 'error' : 'success',
        severity: i.severity,
      });
    });

    scopedLogs.forEach((l) => {
      const isError = ['ERROR', 'FATAL', 'CRITICAL'].includes((l.logLevel || '').toUpperCase());
      allActivities.push({
        id: `log-${l.logId}`,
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
        status: l.logLevel === 'ERROR' ? 'error' : l.logLevel === 'WARN' ? 'warning' : 'success',
        severity: l.logLevel,
      });
    });

    return allActivities
      .sort((a, b) => new Date(b.rawDate).getTime() - new Date(a.rawDate).getTime())
      .filter((a) => matchesSeverity(a.severity, filterSeverity))
      .slice(0, 50);
  }, [scopedDeployments, scopedEvents, scopedIncidents, scopedLogs, filterSeverity]);

  const activityCounts = useMemo(() => {
    let depCount = 0;
    let incCount = 0;
    let logCount = 0;
    for (const a of activityFeed) {
      const idStr = String(a.id);
      if (idStr.startsWith('dep-')) depCount++;
      else if (idStr.startsWith('inc-') || idStr.startsWith('evt-')) incCount++;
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
      return activityFeed.filter((a) => String(a.id).startsWith('inc-') || String(a.id).startsWith('evt-'));
    return activityFeed.filter((a) => String(a.id).startsWith('log-'));
  }, [activityFeed, activityFilter]);

  const systemStatus = useMemo((): { active: boolean; reason: string } => {
    if (resourceSummary.critical > 0) return { active: false, reason: 'Critical Issues Detected' };
    if (health?.overallStatus === 'CRITICAL') return { active: false, reason: 'Integrations Critical' };
    if (health?.overallStatus === 'DEGRADED') return { active: false, reason: 'Degraded Performance' };
    if (health?.overallStatus === 'OPERATIONAL_WITH_WARNINGS' || resourceSummary.warning > 0) {
      return { active: false, reason: 'Operational with Warnings' };
    }
    if (!health && resources.length === 0) return { active: false, reason: 'Status unavailable' };
    return { active: true, reason: 'All Systems Operational' };
  }, [resourceSummary.critical, resourceSummary.warning, health, resources.length]);

  const resetFilters = useCallback(() => {
    setFilterProject('ALL');
    setFilterProvider('ALL');
    setFilterSeverity('ALL');
    setSearchQuery('');
  }, []);

  const toggleDeployments = useCallback(() => setShowAllDeployments((v) => !v), []);
  const toggleIssues = useCallback(() => setShowAllIssues((v) => !v), []);
  const toggleActivity = useCallback(() => setShowAllActivity((v) => !v), []);
  const toggleAutoRefresh = useCallback(() => setAutoRefresh((v) => !v), []);
  const liveOperationsPath = filterProject !== 'ALL' ? `/operations?project=${filterProject}` : '/operations';

  if (loading && !refreshing && projects.length === 0) {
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

          <div className="relative z-10 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6">
            <div className="min-w-0 max-w-2xl">
              <div className="dashboard-eyebrow">SYSTEM CONTROL PLANE · OPSPILOT PLATFORM</div>

              <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-op-fg">
                Dashboard overview
              </h1>
              <p className="mt-2 text-sm text-op-muted leading-relaxed">
                Welcome back, <span className="font-semibold text-op-fg">{user?.name || 'Engineer'}</span>. Real-time telemetry conduits, sovereign health, and AIOps posture at a glance.
              </p>

              {/* Quick Telemetry & Phase 2 AIOps Chips */}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {k8sOverview && (
                  <Link to="/kubernetes" className="dashboard-telemetry">
                    <Cpu className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    <span>{k8sOverview.runningPods} running pods</span>
                    <ArrowUpRight className="w-3 h-3 opacity-70" />
                  </Link>
                )}
                <Link to="/docker" className="dashboard-telemetry">
                  <Box className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span>{resourceSummary.providerCounts['DOCKER'] ?? 0} containers</span>
                  <ArrowUpRight className="w-3 h-3 opacity-70" />
                </Link>
                <div className="dashboard-telemetry">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>{scopedDeployments.length} releases</span>
                </div>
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

            <div className="flex flex-col items-start gap-3.5 shrink-0 lg:items-end">
              <LiveTelemetryTicker
                systemStatusText={systemStatus.reason}
                isOperational={systemStatus.active}
                lastSyncedAt={lastSyncedAt}
                autoRefresh={autoRefresh}
                onToggleAutoRefresh={toggleAutoRefresh}
              />

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  onClick={() => void fetchData(true)}
                  disabled={refreshing}
                  className="gap-2 shadow-xs"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </Button>
                <Button
                  variant="primary"
                  onClick={() => navigate('/projects/new')}
                  className="gap-2 shadow-sm"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Project</span>
                </Button>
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
          onProjectChange={setFilterProject}
          onProviderChange={setFilterProvider}
          onSeverityChange={setFilterSeverity}
          onSearchChange={setSearchQuery}
          onResetFilters={resetFilters}
          filteredResourceCount={filteredResources.length}
          totalResourceCount={projectScopedResources.length}
        />

        {/* 3. Key Metrics KPI Grid */}
        <DashboardKpiGrid
          workloadCount={filteredResources.length}
          resourceSummary={resourceSummary}
          incidentSummary={incidentSummary}
          pipelineSummary={pipelineSummary}
        />

        {/* 4. Primary Operations: Releases & Correlated Issues */}
        <section className="dashboard-primary-grid" aria-label="Recent releases and incidents">
          <DashboardReleasesPanel
            deployments={scopedDeployments}
            showAll={showAllDeployments}
            onToggleShowAll={toggleDeployments}
          />
          <DashboardIssuesPanel
            issues={issueFeed}
            showAll={showAllIssues}
            onToggleShowAll={toggleIssues}
          />
        </section>

        {/* 5. Infrastructure Topology Conduit (scoped by selected project) */}
        <InfrastructureConduit
          providerCounts={resourceSummary.providerCounts}
          selectedProvider={filterProvider}
          onSelectProvider={setFilterProvider}
          className="dashboard-topology"
        />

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
