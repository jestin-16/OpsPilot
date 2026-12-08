import React, { useEffect, useState, useCallback, useMemo } from 'react';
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
  type KubernetesClusterOverview
} from '../services/api';
import { Table, type Column } from '../components/Table';
import { Timeline, type TimelineEvent } from '../components/Timeline';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { StatusIndicator } from '../components/StatusIndicator';
import { Card } from '../components/Card';
import { EmptyState } from '../components/EmptyState';
import { Dropdown } from '../components/Dropdown';
import { 
  Rocket, Server, Activity, RefreshCw, AlertCircle, 
  Terminal, Plus, Filter, ChevronDown, CheckCircle2,
  ExternalLink, ArrowUpRight, Cpu, Layers, ShieldCheck,
  Box, X, ScrollText, Sparkles, Database, Bug, Globe, Bell, MessageSquare, Webhook
} from 'lucide-react';
import { useNavigate, Link } from 'react-router-dom';
import { errorMessage } from '../services/projectApi';
import { deploymentStatusVariant } from '../lib/deployments';
import { openAiCopilot } from '../lib/copilotEvents';
import { DashboardAtmosphere } from '../components/dashboard/DashboardAtmosphere';
import { MetricSparkline } from '../components/dashboard/MetricSparkline';
import { InfrastructureConduit } from '../components/dashboard/InfrastructureConduit';
import { LiveTelemetryTicker } from '../components/dashboard/LiveTelemetryTicker';

const timelineStatus = (variant: string): 'success' | 'error' | 'warning' =>
  variant === 'success' ? 'success' : variant === 'error' ? 'error' : 'warning';

const PROVIDER_LABELS: Record<string, string> = {
  DOCKER: 'Docker Host',
  KUBERNETES: 'Kubernetes',
  AWS: 'AWS',
  VERCEL: 'Vercel',
  ORACLE_CLOUD: 'Oracle Cloud',
  GITHUB: 'GitHub Actions',
  GITLAB: 'GitLab',
  BITBUCKET: 'Bitbucket',
  PROMETHEUS: 'Prometheus',
  LOKI: 'Loki',
  SENTRY: 'Sentry',
  DATADOG: 'Datadog',
  GRAFANA: 'Grafana',
  CLOUDFLARE: 'Cloudflare',
  POSTGRESQL: 'PostgreSQL',
  REDIS: 'Redis',
  TERRAFORM_CLOUD: 'Terraform Cloud',
  SLACK: 'Slack',
  DISCORD: 'Discord',
  MICROSOFT_TEAMS: 'Microsoft Teams',
  PAGERDUTY: 'PagerDuty',
  WEBHOOK: 'Webhook',
};

const PROVIDER_ICONS: Record<string, React.ReactNode> = {
  DOCKER: <Box className="w-4 h-4 text-sky-500" />,
  KUBERNETES: <Cpu className="w-4 h-4 text-blue-500" />,
  AWS: <Server className="w-4 h-4 text-amber-500" />,
  VERCEL: <Layers className="w-4 h-4 text-op-fg" />,
  ORACLE_CLOUD: <Server className="w-4 h-4 text-rose-500" />,
  GITHUB: <Rocket className="w-4 h-4 text-purple-500" />,
  GITLAB: <Rocket className="w-4 h-4 text-orange-500" />,
  BITBUCKET: <Rocket className="w-4 h-4 text-blue-600" />,
  PROMETHEUS: <Activity className="w-4 h-4 text-orange-500" />,
  LOKI: <ScrollText className="w-4 h-4 text-emerald-500" />,
  SENTRY: <Bug className="w-4 h-4 text-rose-500" />,
  DATADOG: <Activity className="w-4 h-4 text-purple-600" />,
  GRAFANA: <Activity className="w-4 h-4 text-orange-500" />,
  CLOUDFLARE: <Globe className="w-4 h-4 text-amber-500" />,
  POSTGRESQL: <Database className="w-4 h-4 text-sky-600" />,
  REDIS: <Database className="w-4 h-4 text-rose-600" />,
  TERRAFORM_CLOUD: <Layers className="w-4 h-4 text-indigo-600" />,
  SLACK: <MessageSquare className="w-4 h-4 text-violet-600" />,
  DISCORD: <MessageSquare className="w-4 h-4 text-indigo-500" />,
  MICROSOFT_TEAMS: <MessageSquare className="w-4 h-4 text-blue-600" />,
  PAGERDUTY: <Bell className="w-4 h-4 text-emerald-600" />,
  WEBHOOK: <Webhook className="w-4 h-4 text-op-muted" />,
};

const SEVERITY_LABELS: Record<string, string> = {
  CRITICAL: 'Critical / Error',
  WARNING: 'Warning',
  INFO: 'Info / Success',
};

const formatEnumLabel = (value: string) =>
  value
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');

const FixWithAiButton: React.FC<{
  onClick: (e: React.MouseEvent) => void;
  title: string;
  className?: string;
}> = ({ onClick, title, className = '' }) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    className={`inline-flex items-center gap-1 rounded-full border border-op-sage/30 bg-op-sage-soft/80 px-2.5 py-0.5 text-[11px] font-medium text-op-sage hover:border-op-sage/50 hover:bg-op-sage-soft transition-colors cursor-pointer shrink-0 ${className}`}
  >
    <Sparkles className="w-3 h-3 shrink-0" />
    <span>Fix with AI</span>
  </button>
);

const matchesSeverity = (value: string | null | undefined, filter: string) => {
  if (filter === 'ALL') return true;
  const severity = (value ?? '').toUpperCase();
  if (filter === 'CRITICAL') return ['CRITICAL', 'ERROR', 'FATAL'].includes(severity);
  if (filter === 'WARNING') return ['WARNING', 'WARN'].includes(severity);
  return ['INFO', 'SUCCESS', 'LOW'].includes(severity);
};

const FilterTrigger: React.FC<{ label: string; active?: boolean }> = ({ label, active = false }) => (
  <button
    type="button"
    className={`group flex min-h-9 min-w-[160px] items-center justify-between gap-3 rounded-[10px] border px-3.5 py-1.5 text-left text-xs font-medium transition-colors duration-150 active:scale-[0.98] ${
      active
        ? 'border-op-sage/50 bg-op-sage-soft/60 text-op-fg'
        : 'border-op-border bg-op-surface text-op-fg hover:bg-op-raised hover:border-op-border-strong'
    }`}
  >
    <span className="truncate">{label}</span>
    <ChevronDown className="w-3.5 h-3.5 text-op-muted shrink-0 transition-transform duration-200 group-hover:translate-y-0.5" />
  </button>
);

export const Dashboard: React.FC = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  // Filters
  const [filterProject, setFilterProject] = useState('ALL');
  const [filterProvider, setFilterProvider] = useState('ALL');
  const [filterSeverity, setFilterSeverity] = useState('ALL');
  const [showAllDeployments, setShowAllDeployments] = useState(false);
  const [showAllIssues, setShowAllIssues] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [activityFilter, setActivityFilter] = useState<'ALL' | 'DEPLOYMENTS' | 'INCIDENTS' | 'LOGS'>('ALL');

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
        projectsData, deploymentsData, pipelinesData, 
        logsData, healthData, resourcesData, eventsData, 
        alertsData, incidentsData, k8sData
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

      // Only notify if core project/deployment requests failed
      const criticalFailures = failedRequests.filter(f => f === 'projects' || f === 'deployments');
      if (criticalFailures.length > 0) {
        setError(`Could not retrieve critical operational data: ${criticalFailures.join(', ')}. Use Refresh to try again.`);
      }
    } catch (err) {
      setError(errorMessage(err, 'Failed to load dashboard data'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Derived metrics for resources
  const filteredResources = useMemo(() => {
    return resources.filter(r => {
      if (filterProject !== 'ALL' && r.projectId?.toString() !== filterProject) return false;
      if (filterProvider !== 'ALL' && r.provider !== filterProvider) return false;
      return true;
    });
  }, [resources, filterProject, filterProvider]);

  const scopedDeployments = useMemo(() => {
    return deployments
      .filter(d => filterProject === 'ALL' || d.projectId?.toString() === filterProject)
      .sort((a, b) => new Date(b.deployedAt).getTime() - new Date(a.deployedAt).getTime());
  }, [deployments, filterProject]);

  const scopedPipelines = useMemo(() => {
    return pipelines.filter(p => filterProject === 'ALL' || p.project?.id?.toString() === filterProject);
  }, [pipelines, filterProject]);

  const scopedIncidents = useMemo(() => {
    return incidents.filter(i =>
      (filterProject === 'ALL' || i.project?.id?.toString() === filterProject) && matchesSeverity(i.severity, filterSeverity)
    ).sort((a, b) => new Date(b.startedAt || b.createdAt).getTime() - new Date(a.startedAt || a.createdAt).getTime());
  }, [incidents, filterProject, filterSeverity]);

  const scopedAlerts = useMemo(() => {
    return alerts.filter(a =>
      (filterProject === 'ALL' || a.projectId?.toString() === filterProject) && matchesSeverity(a.severity, filterSeverity)
    ).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [alerts, filterProject, filterSeverity]);

  const issueFeed = useMemo(() => {
    return [
      ...scopedIncidents.map(incident => ({
        id: `incident-${incident.id}`,
        kind: 'Incident' as const,
        title: incident.title,
        severity: incident.severity,
        status: incident.status,
        timestamp: incident.startedAt || incident.createdAt,
        resource: incident.affectedService,
        resolved: ['RESOLVED', 'CLOSED', 'FIXED'].includes(incident.status.toUpperCase()),
      })),
      ...scopedAlerts.map(alert => ({
        id: `alert-${alert.id}`,
        kind: 'Alert' as const,
        title: alert.eventType,
        severity: alert.severity,
        status: alert.status,
        timestamp: alert.createdAt,
        resource: alert.resource,
        resolved: ['RESOLVED', 'CLOSED', 'FIXED'].includes(alert.status.toUpperCase()),
      })),
    ].sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  }, [scopedIncidents, scopedAlerts]);

  const scopedEvents = useMemo(() => {
    return events.filter(e =>
      (filterProject === 'ALL' || e.projectId?.toString() === filterProject) &&
      (filterProvider === 'ALL' || e.provider === filterProvider)
    );
  }, [events, filterProject, filterProvider]);

  const scopedLogs = useMemo(() => {
    return logs.filter(l =>
      (filterProject === 'ALL' || l.project?.id?.toString() === filterProject) &&
      (filterProvider === 'ALL' || l.providerSource === filterProvider)
    );
  }, [logs, filterProject, filterProvider]);

  const healthyResources = filteredResources.filter(r => r.status === 'HEALTHY' || r.status === 'RUNNING' || r.status === 'ACTIVE').length;
  const criticalResources = filteredResources.filter(r => r.status === 'CRITICAL' || r.status === 'FAILED' || r.status === 'STOPPED').length;
  const warningResources = filteredResources.filter(r => r.status === 'WARNING' || r.status === 'DEGRADED').length;

  const providerCounts = useMemo(() => {
    return resources.reduce((acc: Record<string, number>, r) => {
      acc[r.provider] = (acc[r.provider] || 0) + 1;
      return acc;
    }, {});
  }, [resources]);

  const successPipelines = scopedPipelines.filter(p => ['success', 'SUCCESS', 'completed'].includes(p.status.toLowerCase())).length;
  const pipelineSuccessRate = scopedPipelines.length > 0 ? Math.round((successPipelines / scopedPipelines.length) * 100) : 0;

  // Build live activity feed timeline
  const activityFeed = useMemo(() => {
    const allActivities: (TimelineEvent & { rawDate: string; severity: string })[] = [];
    
    // Add deployments
    scopedDeployments.forEach(d => {
      const isFailed = ['error', 'failed', 'failure'].includes((d.status || '').toLowerCase());
      allActivities.push({
        id: `dep-${d.id}`,
        title: `Deployment ${d.status}: ${d.projectName}`,
        description: (
          <div>
            <p className="break-words">Version {d.version} to {d.environment}</p>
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
        severity: deploymentStatusVariant(d.status) === 'error' ? 'CRITICAL' : deploymentStatusVariant(d.status) === 'warning' ? 'WARNING' : 'INFO'
      });
    });

    // Add events
    scopedEvents.forEach(e => {
      allActivities.push({
        id: `evt-${e.id}`,
        title: `Event: ${e.eventType}`,
        description: errorMessage(e, `Provider: ${e.provider}`),
        timestamp: new Date(e.timestamp).toLocaleString(),
        rawDate: e.timestamp,
        icon: <Activity className="w-4 h-4" />,
        status: e.severity === 'CRITICAL' || e.severity === 'ERROR' ? 'error' : e.severity === 'WARNING' ? 'warning' : 'success',
        severity: e.severity ?? 'INFO'
      });
    });

    // Add incidents
    scopedIncidents.forEach(i => {
      const isOpen = ['OPEN', 'INVESTIGATING'].includes((i.status || '').toUpperCase());
      allActivities.push({
        id: `inc-${i.id}`,
        title: `Incident [${i.status}]: ${i.title}`,
        description: (
          <div>
            <p className="break-words">Severity: {i.severity} · {i.affectedService || 'Platform'}</p>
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
        severity: i.severity
      });
    });
    
    // Add logs
    scopedLogs.forEach(l => {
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
        severity: l.logLevel
      });
    });

    // Sort by timestamp desc and filter
    const sorted = allActivities
      .sort((a, b) => new Date(b.rawDate).getTime() - new Date(a.rawDate).getTime())
      .filter(a => matchesSeverity(a.severity, filterSeverity));
      
    return sorted.slice(0, 50);
  }, [scopedDeployments, scopedEvents, scopedIncidents, scopedLogs, filterSeverity]);

  const filteredActivityFeed = useMemo(() => {
    if (activityFilter === 'ALL') return activityFeed;
    if (activityFilter === 'DEPLOYMENTS') return activityFeed.filter(a => String(a.id).startsWith('dep-'));
    if (activityFilter === 'INCIDENTS') return activityFeed.filter(a => String(a.id).startsWith('inc-') || String(a.id).startsWith('evt-'));
    if (activityFilter === 'LOGS') return activityFeed.filter(a => String(a.id).startsWith('log-'));
    return activityFeed;
  }, [activityFeed, activityFilter]);

  const deploymentColumns: Column<Deployment>[] = [
    { 
      key: 'projectName', 
      header: 'Project',
      render: (d) => (
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-op-raised border border-op-border flex items-center justify-center font-bold text-xs text-op-accent shrink-0">
            {d.projectName?.charAt(0).toUpperCase() || 'P'}
          </div>
          <Link 
            to={d.projectId ? `/projects/${d.projectId}` : '/projects'} 
            className="font-semibold text-op-fg hover:text-op-accent transition-colors truncate max-w-[150px]"
          >
            {d.projectName}
          </Link>
        </div>
      )
    },
    { 
      key: 'version', 
      header: 'Version', 
      render: (d) => <Badge variant="neutral" className="font-mono text-[11px]">{d.version}</Badge> 
    },
    { 
      key: 'environment', 
      header: 'Environment', 
      render: (d) => (
        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium capitalize border ${
          d.environment === 'production' 
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200/70' 
            : d.environment === 'staging'
            ? 'bg-amber-50 text-amber-800 border-amber-200/70'
            : 'bg-sky-50 text-sky-800 border-sky-200/70'
        }`}>
          {d.environment}
        </span>
      )
    },
    { 
      key: 'status', 
      header: 'Status', 
      render: (d) => (
        <Badge variant={deploymentStatusVariant(d.status)}>
          {formatEnumLabel(d.status)}
        </Badge>
      )
    },
    { 
      key: 'url', 
      header: 'Live Endpoint', 
      render: (d) => d.url ? (
        <a 
          href={d.url} 
          target="_blank" 
          rel="noopener noreferrer" 
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-op-accent hover:underline"
        >
          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate max-w-[140px]">{d.url.replace(/^https?:\/\//, '')}</span>
        </a>
      ) : (
        <span className="text-xs text-op-muted italic">Internal</span>
      )
    },
    { 
      key: 'deployedAt', 
      header: 'Deployed', 
      render: (d) => (
        <span className="text-xs text-op-muted whitespace-nowrap">
          {new Date(d.deployedAt).toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
        </span>
      )
    }
  ];

  const getSystemStatus = (): 'active' | 'inactive' | 'pending' | 'error' => {
    if (criticalResources > 0) return 'error';
    if (health?.overallStatus === 'CRITICAL') return 'error';
    if (health?.overallStatus === 'DEGRADED' || health?.overallStatus === 'OPERATIONAL_WITH_WARNINGS' || warningResources > 0) return 'pending';
    if (!health && resources.length === 0) return 'inactive';
    return 'active';
  };

  const getSystemStatusReason = () => {
    if (criticalResources > 0) return 'Critical Issues Detected';
    if (health?.overallStatus === 'CRITICAL') return 'Integrations Critical';
    if (health?.overallStatus === 'DEGRADED') return 'Degraded Performance';
    if (health?.overallStatus === 'OPERATIONAL_WITH_WARNINGS' || warningResources > 0) return 'Operational with Warnings';
    if (!health && resources.length === 0) return 'Status unavailable';
    return 'All Systems Operational';
  };

  const hasActiveFilters = filterProject !== 'ALL' || filterProvider !== 'ALL' || filterSeverity !== 'ALL';

  const resetFilters = () => {
    setFilterProject('ALL');
    setFilterProvider('ALL');
    setFilterSeverity('ALL');
  };

  if (loading && !refreshing && projects.length === 0) {
    return (
      <SidebarLayout>
        <div className="flex h-full min-h-[60vh] flex-col items-center justify-center gap-4">
          <div className="relative">
            <div className="w-12 h-12 rounded-full border-2 border-op-accent/20 border-t-op-accent animate-spin" />
            <Cpu className="w-5 h-5 text-op-accent absolute inset-0 m-auto" />
          </div>
          <p className="text-xs font-semibold text-op-muted uppercase tracking-wider">Loading Command Center...</p>
        </div>
      </SidebarLayout>
    );
  }

  return (
    <SidebarLayout>
      <div className="dashboard-overview">

        {/* 1. Hero Command Center Banner with Atmospheric Live Canvas */}
        <div className="dashboard-intro">
          <DashboardAtmosphere />

          <div className="relative z-10 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-6">
            <div className="min-w-0 max-w-2xl">
              <div className="dashboard-eyebrow">SYSTEM CONTROL PLANE · OPSPILOT PLATFORM</div>
              
              <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-op-fg">
                Dashboard overview
              </h1>
              <p className="mt-2 text-sm text-op-muted leading-relaxed">
                Welcome back, <span className="font-semibold text-op-fg">{user?.name || 'Engineer'}</span>. Real-time telemetry conduits, sovereign health, and multi-cloud workloads at a glance.
              </p>

              {/* Quick Telemetry Chips */}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {k8sOverview && (
                  <Link
                    to="/kubernetes"
                    className="dashboard-telemetry"
                  >
                    <Cpu className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    <span>{k8sOverview.runningPods} running pods</span>
                    <ArrowUpRight className="w-3 h-3 opacity-70" />
                  </Link>
                )}
                <Link
                  to="/docker"
                  className="dashboard-telemetry"
                >
                  <Box className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span>{providerCounts['DOCKER'] ?? 0} containers</span>
                  <ArrowUpRight className="w-3 h-3 opacity-70" />
                </Link>
                <div className="dashboard-telemetry">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>{deployments.length} releases</span>
                </div>
              </div>
            </div>

            {/* Actions & Live Telemetry HUD Bar */}
            <div className="flex flex-col items-start gap-3.5 shrink-0 lg:items-end">
              <LiveTelemetryTicker
                systemStatusText={getSystemStatusReason()}
                isOperational={getSystemStatus() === 'active'}
              />

              <div className="flex flex-wrap items-center gap-2">
                <Button 
                  variant="secondary" 
                  onClick={() => fetchData(true)} 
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
          <div role="alert" className="bg-rose-500/10 text-rose-700 dark:text-rose-300 p-4 rounded-2xl border border-rose-500/20 flex flex-wrap items-center justify-between gap-3 animate-in fade-in">
            <div className="flex items-center gap-3 min-w-0">
              <AlertCircle className="w-5 h-5 shrink-0 text-rose-500" />
              <p className="text-xs sm:text-sm font-medium">{error}</p>
            </div>
            <Button variant="secondary" onClick={() => fetchData(true)} disabled={refreshing} className="py-1 text-xs">Retry</Button>
          </div>
        )}

        {/* 2. Unified Scope & Resource Filters */}
        <div className="dashboard-filterbar flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5 px-1 text-xs font-medium text-op-muted">
              <Filter className="w-3.5 h-3.5 text-op-muted" /> Filters
            </div>

            <Dropdown
              align="left"
              trigger={
                <FilterTrigger
                  active={filterProject !== 'ALL'}
                  label={filterProject === 'ALL' ? 'All Projects' : projects.find(p => p.id.toString() === filterProject)?.projectName || 'Select Project'}
                />
              }
              items={[
                { key: 'ALL', label: 'All Projects', onClick: () => setFilterProject('ALL') },
                ...projects.map(p => ({
                  key: p.id.toString(),
                  label: p.projectName,
                  onClick: () => setFilterProject(p.id.toString())
                }))
              ]}
            />

            <Dropdown
              align="left"
              trigger={
                <FilterTrigger 
                  active={filterProvider !== 'ALL'}
                  label={filterProvider === 'ALL' ? 'All Providers' : PROVIDER_LABELS[filterProvider] ?? filterProvider} 
                />
              }
              items={[
                { key: 'ALL', label: 'All Providers', onClick: () => setFilterProvider('ALL') },
                ...Object.entries(PROVIDER_LABELS).map(([key, label]) => ({
                  key,
                  label,
                  icon: PROVIDER_ICONS[key],
                  onClick: () => setFilterProvider(key)
                }))
              ]}
            />

            <Dropdown
              align="left"
              trigger={
                <FilterTrigger 
                  active={filterSeverity !== 'ALL'}
                  label={filterSeverity === 'ALL' ? 'All Severities' : SEVERITY_LABELS[filterSeverity] ?? filterSeverity} 
                />
              }
              items={[
                { key: 'ALL', label: 'All Severities', onClick: () => setFilterSeverity('ALL') },
                ...Object.entries(SEVERITY_LABELS).map(([key, label]) => ({ key, label, onClick: () => setFilterSeverity(key) })),
              ]}
            />

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-op-muted hover:text-op-fg hover:bg-op-raised border border-dashed border-op-border transition-colors"
              >
                <X className="w-3 h-3" /> Reset Filters
              </button>
            )}
          </div>

          <div className="text-xs text-op-muted px-0.5 tabular-nums">
            Showing <span className="font-semibold text-op-fg">{filteredResources.length}</span> of {resources.length} resources
          </div>
        </div>

        {/* 3. Key Metrics KPI Grid */}
        <div className="dashboard-metrics dashboard-metrics-four">
          <Card className="flex flex-col">
            <div className="dashboard-metric-heading">
              <span className="text-xs font-medium text-op-muted">Workloads</span>
              <div className="dashboard-metric-icon !bg-op-sage-soft !text-op-sage">
                <Layers className="w-4 h-4" />
              </div>
            </div>
            <div className="flex min-h-12 items-center justify-between gap-2">
              <div className="text-3xl font-semibold text-op-fg tracking-tight tabular-nums">
                {filteredResources.length}
              </div>
              <span className="text-[11px] font-mono text-op-sage font-medium bg-op-sage-soft px-2.5 py-0.5 rounded-full border border-op-sage/20">
                Live
              </span>
            </div>
            <div className="mt-auto pt-3 space-y-2">
              <p className="text-xs text-op-muted">
                Pods, containers &amp; services
              </p>
              <MetricSparkline type="wave" color="#526c57" />
            </div>
          </Card>

          <Card className="flex flex-col">
            <div className="dashboard-metric-heading">
              <span className="text-xs font-medium text-op-muted">Healthy workloads</span>
              <div className="dashboard-metric-icon !bg-emerald-50 !text-emerald-600">
                <CheckCircle2 className="w-4 h-4" />
              </div>
            </div>
            <div className="flex min-h-12 items-center justify-between gap-3">
              <div className="text-3xl font-semibold text-emerald-600 tracking-tight tabular-nums">
                {healthyResources}
              </div>
              <MetricSparkline
                type="gauge"
                value={filteredResources.length ? Math.round((healthyResources / filteredResources.length) * 100) : 100}
                color="#10b981"
                className="shrink-0"
              />
            </div>
            <div className="mt-auto pt-3">
              <p className="text-xs text-op-muted">
                {warningResources} {warningResources === 1 ? 'warning' : 'warnings'} · {criticalResources} critical
              </p>
            </div>
          </Card>

          <Card className="flex flex-col">
            <div className="dashboard-metric-heading">
              <span className="text-xs font-medium text-op-muted">Active incidents</span>
              <div className={`dashboard-metric-icon ${
                criticalResources > 0 || scopedIncidents.some(i => i.status === 'OPEN')
                  ? '!bg-rose-50 !text-rose-600'
                  : '!bg-emerald-50 !text-emerald-600'
              }`}>
                <ShieldCheck className="w-4 h-4" />
              </div>
            </div>
            <div className="flex min-h-12 items-center justify-between gap-3">
              <div className="text-3xl font-semibold text-op-fg tracking-tight tabular-nums">
                {scopedIncidents.filter(i => !['RESOLVED', 'CLOSED', 'FIXED'].includes(i.status.toUpperCase())).length}
              </div>
              <MetricSparkline
                type="radar"
                value={scopedIncidents.filter(i => !['RESOLVED', 'CLOSED', 'FIXED'].includes(i.status.toUpperCase())).length}
                className="shrink-0"
              />
            </div>
            <div className="mt-auto pt-3">
              <p className="text-xs text-op-muted">
                {scopedIncidents.filter(i => ['RESOLVED', 'CLOSED', 'FIXED'].includes(i.status.toUpperCase())).length} resolved recently
              </p>
            </div>
          </Card>

          <Card className="flex flex-col">
            <div className="dashboard-metric-heading">
              <span className="text-xs font-medium text-op-muted">Pipeline success</span>
              <div className="dashboard-metric-icon">
                <Activity className="w-4 h-4 text-op-sage" />
              </div>
            </div>
            <div className="flex min-h-12 items-center justify-between gap-2">
              <span className="text-3xl font-semibold text-op-fg tracking-tight tabular-nums">{pipelineSuccessRate}%</span>
              <span className="text-xs text-op-muted font-mono tabular-nums">({successPipelines}/{scopedPipelines.length} runs)</span>
            </div>
            <div className="mt-auto pt-3 flex items-center gap-3">
              <div className="h-1.5 flex-1 min-w-[48px] bg-op-border/60 rounded-full overflow-hidden">
                <div
                  className="h-full bg-op-sage rounded-full transition-all duration-500"
                  style={{ width: `${pipelineSuccessRate}%` }}
                />
              </div>
              <MetricSparkline type="bars" value={pipelineSuccessRate} color="#526c57" />
            </div>
          </Card>
        </div>

        <section className="dashboard-primary-grid" aria-label="Recent releases and incidents">
          <Card className="dashboard-panel dashboard-releases">
              <div className="dashboard-panel-heading">
                <div>
                  <h2 className="text-base font-bold text-op-fg">Recent deployments</h2>
                  <p className="text-xs text-op-muted mt-0.5">Live release status across production and staging</p>
                </div>
                <Link 
                  to="/deployments" 
                  className="inline-flex items-center gap-1 text-xs font-semibold text-op-accent hover:underline"
                >
                  View all releases <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>

              {scopedDeployments.length > 0 ? (
                <Table 
                  data={showAllDeployments ? scopedDeployments : scopedDeployments.slice(0, 5)}
                  columns={deploymentColumns} 
                  keyExtractor={(d) => d.id} 
                />
              ) : (
                <EmptyState className="dashboard-empty-state" title="No Deployments Found" description="No deployments match your selected project filter." icon={<Rocket />} />
              )}
              {scopedDeployments.length > 5 && (
                <button type="button" className="dashboard-expand" aria-expanded={showAllDeployments} onClick={() => setShowAllDeployments(value => !value)}>
                  {showAllDeployments ? 'Show less' : `Show all ${scopedDeployments.length} releases`}
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAllDeployments ? 'rotate-180' : ''}`} />
                </button>
              )}
            </Card>
          <Card className="dashboard-panel dashboard-issues">
              <div className="dashboard-panel-heading">
                <div>
                  <h2 className="text-base font-bold text-op-fg">Alerts & incidents</h2>
                  <p className="text-xs text-op-muted mt-0.5">Issues that need your attention</p>
                </div>
                <Link 
                  to="/incidents" 
                  className="inline-flex items-center gap-1 text-xs font-semibold text-op-accent hover:underline"
                >
                  Manage incidents <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>

              {issueFeed.length > 0 ? (
                <div className={`dashboard-feed divide-y divide-op-border ${showAllIssues ? 'dashboard-feed-scroll' : ''}`}>
                  {(showAllIssues ? issueFeed : issueFeed.slice(0, 5)).map(issue => (
                    <div key={issue.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 py-3.5 first:pt-0 last:pb-0">
                      <div className="min-w-0 flex-1">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className={`h-2 w-2 shrink-0 rounded-full ${
                            issue.resolved 
                              ? 'bg-emerald-500' 
                              : issue.severity.toUpperCase() === 'INFO' 
                              ? 'bg-sky-500' 
                              : issue.severity.toUpperCase() === 'WARNING' || issue.severity.toUpperCase() === 'WARN' 
                              ? 'bg-amber-500' 
                              : 'bg-rose-500'
                          }`} />
                          <p className="break-words text-sm font-medium text-op-fg">{issue.title}</p>
                        </div>
                        <p className="mt-1 pl-4 text-xs text-op-muted">
                          {issue.kind} · <span className="font-medium">{formatEnumLabel(issue.severity)}</span>
                          {issue.resource ? ` · ${issue.resource}` : ''} · {new Date(issue.timestamp).toLocaleDateString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 pl-4 sm:pl-0 shrink-0">
                        {!issue.resolved && (
                          <FixWithAiButton
                            onClick={(e) => {
                              e.stopPropagation();
                              openAiCopilot(
                                `Diagnose operational issue [${issue.kind} - ${issue.severity}]: "${issue.title}". Resource: ${issue.resource || 'Platform'}. Correlate error logs and generate a 3-step prescriptive remediation plan.`
                              );
                            }}
                            title="Diagnose with AI Copilot & get remediation steps"
                          />
                        )}
                        <Badge 
                          variant={issue.resolved ? 'success' : ['CRITICAL', 'ERROR', 'FATAL'].includes(issue.severity.toUpperCase()) ? 'error' : issue.severity.toUpperCase() === 'INFO' ? 'info' : 'warning'} 
                          className="shrink-0"
                        >
                          {formatEnumLabel(issue.status)}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState className="dashboard-empty-state" title="All Systems Clear" description="No operational incidents match your filters." icon={<ShieldCheck />} />
              )}
              {issueFeed.length > 5 && (
                <button type="button" className="dashboard-expand" aria-expanded={showAllIssues} onClick={() => setShowAllIssues(value => !value)}>
                  {showAllIssues ? 'Show less' : `Show all ${issueFeed.length} issues`}
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAllIssues ? 'rotate-180' : ''}`} />
                </button>
              )}
            </Card>
        </section>

        {/* Infrastructure topology follows the primary release and incident actions. */}
        <InfrastructureConduit
          providerCounts={providerCounts}
          selectedProvider={filterProvider}
          onSelectProvider={setFilterProvider}
          className="dashboard-topology"
        />

        <section className="dashboard-secondary-grid" aria-label="Activity and system health">
          <Card className="dashboard-panel dashboard-activity">
              <div className="dashboard-panel-heading flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full bg-op-sage" />
                    <h2 className="text-base font-bold text-op-fg">Recent activity</h2>
                  </div>
                  <p className="text-xs text-op-muted mt-0.5">Latest deployments, logs, and events</p>
                </div>

                {/* Feed Filter Segmented Controls */}
                <div className="w-full sm:w-auto grid grid-cols-4 sm:inline-flex items-center gap-1 rounded-xl border border-op-border bg-op-raised/60 p-1">
                  {(['ALL', 'DEPLOYMENTS', 'INCIDENTS', 'LOGS'] as const).map(tab => (
                    <button
                      key={tab}
                      type="button"
                      aria-selected={activityFilter === tab}
                      onClick={() => setActivityFilter(tab)}
                      className="dashboard-feed-tab"
                    >
                      {tab === 'ALL' ? 'All' : tab === 'DEPLOYMENTS' ? 'Releases' : tab === 'INCIDENTS' ? 'Alerts' : 'Logs'}
                    </button>
                  ))}
                </div>
              </div>

              {filteredActivityFeed.length > 0 ? (
                <div className={`dashboard-feed pt-1 ${showAllActivity ? 'dashboard-feed-scroll' : ''}`}>
                  <Timeline events={showAllActivity ? filteredActivityFeed : filteredActivityFeed.slice(0, 5)} />
                </div>
              ) : (
                <EmptyState className="dashboard-empty-state" title="No Activity" description="No recent events match this filter tab." icon={<Activity />} />
              )}
              {filteredActivityFeed.length > 5 && (
                <button type="button" className="dashboard-expand" aria-expanded={showAllActivity} onClick={() => setShowAllActivity(value => !value)}>
                  {showAllActivity ? 'Show less' : `Show all ${filteredActivityFeed.length} events`}
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAllActivity ? 'rotate-180' : ''}`} />
                </button>
              )}
            </Card>
          <Card className="dashboard-panel dashboard-cluster">
            <div className="dashboard-panel-heading">
              <div><h2>Kubernetes cluster</h2><p>Nodes and workloads at a glance</p></div>
              <Badge variant={k8sOverview?.status === 'Healthy' ? 'success' : 'neutral'}>{k8sOverview?.status || 'Unavailable'}</Badge>
            </div>
            <div className="dashboard-cluster-stats">
              <div><span>Nodes</span><strong>{k8sOverview?.nodeCount ?? '—'}</strong></div>
              <div><span>Running pods</span><strong>{k8sOverview?.runningPods ?? '—'}</strong></div>
              <div><span>Failed pods</span><strong className={k8sOverview?.failedPods ? 'text-rose-600' : ''}>{k8sOverview?.failedPods ?? '—'}</strong></div>
            </div>
            {k8sOverview && k8sOverview.podCount > 0 && (
              <div className="my-3">
                <div className="flex justify-between text-[11px] text-op-muted font-mono mb-1.5">
                  <span>Pod Allocation</span>
                  <span className="font-semibold text-op-fg">{k8sOverview.runningPods} / {k8sOverview.podCount} Running</span>
                </div>
                <div className="flex h-2 w-full overflow-hidden rounded-full bg-op-raised">
                  <div 
                    className="bg-emerald-500 h-full transition-all duration-500" 
                    style={{ width: `${(k8sOverview.runningPods / k8sOverview.podCount) * 100}%` }}
                    title={`${k8sOverview.runningPods} Running`}
                  />
                  <div 
                    className="bg-amber-400 h-full transition-all duration-500" 
                    style={{ width: `${Math.max(0, ((k8sOverview.podCount - k8sOverview.runningPods - (k8sOverview.failedPods || 0)) / k8sOverview.podCount) * 100)}%` }}
                    title="Pending"
                  />
                  {k8sOverview.failedPods ? (
                    <div 
                      className="bg-rose-500 h-full transition-all duration-500" 
                      style={{ width: `${(k8sOverview.failedPods / k8sOverview.podCount) * 100}%` }}
                      title={`${k8sOverview.failedPods} Failed`}
                    />
                  ) : null}
                </div>
              </div>
            )}
            <p className="text-xs text-op-muted leading-relaxed">{k8sOverview?.message || (k8sOverview ? `${k8sOverview.podCount} total pods reported by your cluster.` : 'Connect a cluster to see workload health here.')}</p>
            <div className="dashboard-panel-footer">
              <Link to="/kubernetes">Cluster & workloads <ArrowUpRight className="h-3.5 w-3.5" /></Link>
              <Link to="/kubernetes/logs">Pod logs <ArrowUpRight className="h-3.5 w-3.5" /></Link>
            </div>
          </Card>
          <Card className="dashboard-panel dashboard-integrations">
              <div className="dashboard-panel-heading">
                <div><h2>Integration status</h2><p>Connection health across your providers</p></div>
                <div className="dashboard-metric-icon">
                  <Server className="h-4 w-4" />
                </div>
              </div>
              {health?.integrations && health.integrations.length > 0 ? (
                <div className="dashboard-integration-list">
                  {health.integrations.map(integration => (
                    <div key={integration.provider} className="dashboard-integration-row">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="p-1.5 rounded-lg bg-op-raised border border-op-border shrink-0">
                          {PROVIDER_ICONS[integration.provider] || <Server className="w-3.5 h-3.5 text-op-muted" />}
                        </span>
                        <div className="min-w-0">
                          <p className="font-semibold text-xs text-op-fg truncate">{PROVIDER_LABELS[integration.provider] ?? integration.provider}</p>
                          {integration.message && (
                            <p className="text-xs text-op-muted break-words">{integration.message}</p>
                          )}
                        </div>
                      </div>
                      <StatusIndicator
                        status={integration.status === 'CONNECTED' ? 'active' : integration.status === 'DISABLED' ? 'inactive' : 'error'}
                        text={integration.status.toLowerCase()}
                        className="shrink-0 text-xs"
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState className="dashboard-empty-state" title="No Integrations" description="Health metrics are unavailable." icon={<Server />} />
              )}
            </Card>
        </section>

      </div>
    </SidebarLayout>
  );
};
