import type { NotificationItem } from '../services/api';

export type NotificationToolTab =
  | 'all'
  | 'cicd'
  | 'kubernetes'
  | 'docker'
  | 'blackbox'
  | 'logs'
  | 'deployments'
  | 'metrics';

export type NotificationToolIconKey =
  | 'cicd'
  | 'kubernetes'
  | 'docker'
  | 'blackbox'
  | 'logs'
  | 'deployments'
  | 'metrics';

export interface NotificationToolMeta {
  tab: Exclude<NotificationToolTab, 'all'>;
  label: string;
  badgeClass: string;
  deepLinkPath: string;
  deepLinkLabel: string;
  iconKey: NotificationToolIconKey;
}

export function isNotificationUnread(n: NotificationItem): boolean {
  return !n.read && !(n as unknown as { isRead?: boolean }).isRead;
}

export function isAiAlertNotification(n: NotificationItem): boolean {
  return n.type === 'PIPELINE_AI_DIAGNOSIS' || Boolean(n.aiExplanation || n.aiRemediation);
}

export function scopeNotificationsToProject(
  items: NotificationItem[],
  projectId: number | null,
): NotificationItem[] {
  if (projectId == null) return items;
  return items.filter((n) => n.projectId == null || n.projectId === projectId);
}

export function getIncidentInvestigationPath(n: NotificationItem): string | null {
  if (!n.incidentId || !n.projectId) return null;
  return `/incidents?incident=${n.incidentId}&project=${n.projectId}`;
}

export function getGuidedRemediationPath(n: NotificationItem): string | null {
  if (!n.incidentId || !n.projectId) return null;
  return `/incidents?incident=${n.incidentId}&project=${n.projectId}&section=remediation`;
}

/**
 * Single source of truth for notification tool classification and destination routing,
 * shared by NotificationCenter, SidebarLayout AI banners, and other alert entry points.
 */
export function classifyTool(n: NotificationItem): NotificationToolMeta {
  const raw = `${n.sourceType ?? ''} ${n.type ?? ''} ${n.title ?? ''} ${n.message ?? ''}`.toUpperCase();
  const source = n.sourceType?.trim().toUpperCase() ?? '';
  const type = n.type?.trim().toUpperCase() ?? '';

  const cicdMeta = (): NotificationToolMeta => {
    const isExternalNonGithub =
      source === 'GITLAB' ||
      source === 'GITLAB_CI' ||
      source === 'JENKINS' ||
      (source !== 'GITHUB_ACTIONS' &&
        source !== 'GITHUB' &&
        source !== 'PULL_REQUEST' &&
        (raw.includes('GITLAB') || raw.includes('JENKINS')));
    if (isExternalNonGithub) {
      return {
        tab: 'cicd',
        label: n.sourceType?.replace(/_/g, ' ') || (raw.includes('GITLAB') ? 'GitLab CI' : 'Jenkins'),
        badgeClass: 'git-badge-fail',
        deepLinkPath: n.pipelineRunId ? `/pipelines/${n.pipelineRunId}` : '/pipelines',
        deepLinkLabel: n.pipelineRunId ? 'Inspect Pipeline Run →' : 'Open Pipelines →',
        iconKey: 'cicd',
      };
    }
    return {
      tab: 'cicd',
      label: n.sourceType?.replace(/_/g, ' ') || 'CI/CD',
      badgeClass: 'git-badge-fail',
      deepLinkPath: n.pipelineRunId ? `/github?tab=actions&runId=${n.pipelineRunId}` : '/github',
      deepLinkLabel: n.pipelineRunId ? 'Inspect Workflow Logs →' : 'Open GitHub Activity →',
      iconKey: 'cicd',
    };
  };

  const kubernetesMeta = (): NotificationToolMeta => ({
    tab: 'kubernetes',
    label: 'Kubernetes',
    badgeClass: 'git-badge-fail',
    deepLinkPath: '/kubernetes',
    deepLinkLabel: 'Open Kubernetes Workloads →',
    iconKey: 'kubernetes',
  });

  const dockerMeta = (): NotificationToolMeta => ({
    tab: 'docker',
    label: 'Docker',
    badgeClass: 'git-badge-warn',
    deepLinkPath: '/docker',
    deepLinkLabel: 'Open Docker Containers →',
    iconKey: 'docker',
  });

  const blackboxMeta = (): NotificationToolMeta => ({
    tab: 'blackbox',
    label: 'Blackbox Probe',
    badgeClass: 'git-badge-warn',
    deepLinkPath: '/blackbox',
    deepLinkLabel: 'Open Blackbox Probes →',
    iconKey: 'blackbox',
  });

  const deploymentMeta = (): NotificationToolMeta => {
    const isFailed = raw.includes('FAIL') || raw.includes('ERROR');
    return {
      tab: 'deployments',
      label: 'Deployment',
      badgeClass: isFailed ? 'git-badge-fail' : 'git-badge-pass',
      deepLinkPath: '/deployments',
      deepLinkLabel: 'Open Deployments →',
      iconKey: 'deployments',
    };
  };

  const metricsMeta = (label = 'Prometheus'): NotificationToolMeta => ({
    tab: 'metrics',
    label,
    badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
    deepLinkPath: n.projectId ? `/operations?project=${n.projectId}` : '/operations',
    deepLinkLabel: 'Inspect metric context →',
    iconKey: 'metrics',
  });

  const incidentPath = (): string => {
    if (n.incidentId && n.projectId) {
      return `/incidents?incident=${n.incidentId}&project=${n.projectId}`;
    }
    if (n.incidentId) {
      return `/incidents?incident=${n.incidentId}`;
    }
    return '/incidents';
  };

  const logsMeta = (isIncident: boolean): NotificationToolMeta => ({
    tab: 'logs',
    label: n.sourceType?.replace(/_/g, ' ') || 'Logs & Alerts',
    badgeClass: raw.includes('RESOLVED') || raw.includes('SUCCESS') ? 'git-badge-pass' : 'git-badge-warn',
    deepLinkPath: isIncident ? incidentPath() : '/logs',
    deepLinkLabel: isIncident ? 'Open Incident Management →' : 'Open System Logs →',
    iconKey: 'logs',
  });

  // Recognized sourceType decides both tab and destination regardless of message wording.
  switch (source) {
    case 'PROMETHEUS':
      return metricsMeta('Prometheus');
    case 'ANOMALY':
      return metricsMeta('Metric Anomaly');
    case 'SLO':
      return metricsMeta('SLO');
    case 'CAPACITY_COST':
      return metricsMeta('Capacity & Cost');
    case 'GITHUB_ACTIONS':
    case 'GITHUB':
    case 'GITLAB':
    case 'GITLAB_CI':
    case 'JENKINS':
    case 'PULL_REQUEST':
      return cicdMeta();
    case 'KUBERNETES':
      return kubernetesMeta();
    case 'DOCKER':
      return dockerMeta();
    case 'BLACKBOX':
      return blackboxMeta();
    case 'DEPLOYMENT':
      return deploymentMeta();
    case 'SYSTEM_LOGS':
      return logsMeta(false);
    case 'INCIDENT':
      return logsMeta(true);
    default:
      break;
  }

  // Legacy inference when sourceType is missing or unknown.
  if (type === 'METRIC_ANOMALY') {
    return metricsMeta('Prometheus');
  }
  if (
    raw.includes('GITHUB') ||
    raw.includes('PIPELINE') ||
    raw.includes('JENKINS') ||
    raw.includes('GITLAB') ||
    raw.includes('PULL_REQUEST') ||
    n.pipelineRunId != null
  ) {
    return cicdMeta();
  }
  if (raw.includes('KUBE') || raw.includes('POD') || raw.includes('CRASHLOOP') || raw.includes('K8S')) {
    return kubernetesMeta();
  }
  if (raw.includes('DOCKER') || raw.includes('CONTAINER')) {
    return dockerMeta();
  }
  if (raw.includes('BLACKBOX') || raw.includes('PROBE') || raw.includes('TLS') || raw.includes('HTTP 5')) {
    return blackboxMeta();
  }
  if (raw.includes('DEPLOY')) {
    return deploymentMeta();
  }
  return logsMeta(raw.includes('INCIDENT'));
}

export function getNotificationDestination(n: NotificationItem): string {
  return classifyTool(n).deepLinkPath;
}
