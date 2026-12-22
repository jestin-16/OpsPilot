import type { Alert, Incident, PipelineRun, PlatformResource } from '../services/api';

export const PROVIDER_LABELS: Record<string, string> = {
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

export const SEVERITY_LABELS: Record<string, string> = {
  CRITICAL: 'Critical / Error',
  WARNING: 'Warning',
  INFO: 'Info / Success',
};

export const RESOLVED_STATUSES = new Set(['RESOLVED', 'CLOSED', 'FIXED']);
const HEALTHY_STATUSES = new Set(['HEALTHY', 'RUNNING', 'ACTIVE', 'READY', 'UP', 'ONLINE']);
const CRITICAL_STATUSES = new Set(['CRITICAL', 'FAILED', 'STOPPED', 'ERROR', 'DOWN', 'UNHEALTHY', 'OFFLINE']);
const WARNING_STATUSES = new Set(['WARNING', 'DEGRADED']);

export const formatEnumLabel = (value: string): string =>
  value
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');

export const matchesSeverity = (value: string | null | undefined, filter: string): boolean => {
  if (filter === 'ALL') return true;
  const severity = (value ?? '').toUpperCase();
  if (filter === 'CRITICAL') return ['CRITICAL', 'ERROR', 'FATAL', 'HIGH'].includes(severity);
  if (filter === 'WARNING') return ['WARNING', 'WARN', 'MEDIUM'].includes(severity);
  return filter === 'INFO' && ['INFO', 'SUCCESS', 'LOW', 'DEBUG', 'TRACE'].includes(severity);
};

export const severityStatus = (value?: string | null) =>
  matchesSeverity(value, 'CRITICAL') ? 'error' : matchesSeverity(value, 'WARNING') ? 'warning' : 'success';

export function matchesProvider(value: string | null | undefined, filter: string) {
  const provider = value?.toUpperCase();
  return filter === 'ALL' || provider === filter ||
    (filter === 'ORACLE_CLOUD' && provider === 'OCI') ||
    (filter === 'GITHUB' && provider === 'GITHUB_ACTIONS');
}

export const matchesSearch = (query: string, ...fields: (string | null | undefined)[]): boolean => {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  return fields.some((field) => field != null && field.toLowerCase().includes(normalized));
};

export interface ResourceSummary {
  healthy: number;
  warning: number;
  critical: number;
  healthPercent: number;
  providerCounts: Record<string, number>;
}

export function summarizeResources(
  projectResources: PlatformResource[],
  filteredResources: PlatformResource[]
): ResourceSummary {
  const providerCounts: Record<string, number> = {};
  for (const r of projectResources) {
    providerCounts[r.provider] = (providerCounts[r.provider] || 0) + 1;
  }

  let healthy = 0;
  let warning = 0;
  let critical = 0;
  for (const r of filteredResources) {
    const status = (r.status || '').toUpperCase();
    if (HEALTHY_STATUSES.has(status)) healthy++;
    else if (CRITICAL_STATUSES.has(status)) critical++;
    else if (WARNING_STATUSES.has(status)) warning++;
  }

  const healthPercent = filteredResources.length
    ? Math.round((healthy / filteredResources.length) * 100)
    : 0;

  return { healthy, warning, critical, healthPercent, providerCounts };
}

export interface IncidentSummary {
  openCount: number;
  resolvedCount: number;
  hasOpenIncident: boolean;
  highestBlastScore: number;
}

export function summarizeIncidents(scopedIncidents: Incident[]): IncidentSummary {
  let openCount = 0;
  let resolvedCount = 0;
  let highestBlastScore = 0;

  for (const incident of scopedIncidents) {
    const status = (incident.status || '').toUpperCase();
    if (RESOLVED_STATUSES.has(status)) {
      resolvedCount++;
    } else {
      openCount++;
      if ((incident.blastRadiusScore ?? 0) > highestBlastScore) {
        highestBlastScore = incident.blastRadiusScore ?? 0;
      }
    }
  }

  return {
    openCount,
    resolvedCount,
    hasOpenIncident: openCount > 0,
    highestBlastScore,
  };
}

export interface PipelineSummary {
  total: number;
  successCount: number;
  successRate: number;
  outcomeSeries: number[];
}

export function pipelineOutcome(run: Pick<PipelineRun, 'status' | 'exitCode'>) {
  const status = run.status.toLowerCase();
  if (['success', 'succeeded', 'passed'].includes(status)) return 'success';
  if (['failure', 'failed', 'error', 'timed_out'].includes(status)) return 'failed';
  if (status === 'completed' && run.exitCode != null) return run.exitCode === 0 ? 'success' : 'failed';
  return null;
}

export function summarizePipelines(scopedPipelines: PipelineRun[]): PipelineSummary {
  const outcomes: number[] = [];
  for (const run of scopedPipelines) {
    const outcome = pipelineOutcome(run);
    if (outcome) outcomes.push(outcome === 'success' ? 100 : 25);
  }
  const total = outcomes.length;
  const successCount = outcomes.filter((value) => value === 100).length;
  const successRate = total ? Math.round((successCount / total) * 100) : 0;
  return { total, successCount, successRate, outcomeSeries: outcomes.slice(0, 8).reverse() };
}

export interface DashboardIssueItem {
  id: string;
  kind: 'Incident' | 'Alert';
  incidentId?: number;
  projectId?: number | null;
  title: string;
  severity: string;
  status: string;
  timestamp: string;
  resource?: string | null;
  environment?: string | null;
  blastRadius?: string | null;
  blastRadiusScore?: number | null;
  alertCount?: number | null;
  resolved: boolean;
}

export function buildIssueFeed(scopedIncidents: Incident[], scopedAlerts: Alert[]): DashboardIssueItem[] {
  const items: DashboardIssueItem[] = [
    ...scopedIncidents.map((incident) => ({
      id: `incident-${incident.id}`,
      kind: 'Incident' as const,
      incidentId: incident.id,
      projectId: incident.project?.id ?? null,
      title: incident.title,
      severity: incident.severity,
      status: incident.status,
      timestamp: incident.startedAt || incident.createdAt,
      resource: incident.affectedService,
      environment: incident.environment,
      blastRadius: incident.blastRadius,
      blastRadiusScore: incident.blastRadiusScore,
      alertCount: incident.alertCount,
      resolved: RESOLVED_STATUSES.has(incident.status.toUpperCase()),
    })),
    ...scopedAlerts.map((alert) => ({
      id: `alert-${alert.id}`,
      kind: 'Alert' as const,
      projectId: alert.projectId ?? null,
      title: alert.eventType,
      severity: alert.severity,
      status: alert.status,
      timestamp: alert.createdAt,
      resource: alert.service || alert.resource,
      environment: alert.environment,
      resolved: RESOLVED_STATUSES.has(alert.status.toUpperCase()),
    })),
  ];

  return items.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
}
