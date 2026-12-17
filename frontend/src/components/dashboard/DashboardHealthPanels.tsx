import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Server } from 'lucide-react';
import { Card } from '../Card';
import { Badge } from '../Badge';
import { EmptyState } from '../EmptyState';
import { StatusIndicator } from '../StatusIndicator';
import type { IntegrationHealthResponse, KubernetesClusterOverview } from '../../services/api';
import { PROVIDER_LABELS } from '../../lib/dashboardUtils';
import { PROVIDER_ICONS } from './providerIcons';

export const DashboardClusterCard: React.FC<{ k8sOverview: KubernetesClusterOverview | null }> = React.memo(({
  k8sOverview,
}) => (
  <Card className="dashboard-panel dashboard-cluster">
    <div className="dashboard-panel-heading">
      <div>
        <h2>Kubernetes cluster</h2>
        <p>Nodes and workloads at a glance</p>
      </div>
      <Badge variant={k8sOverview?.status === 'Healthy' ? 'success' : 'neutral'}>
        {k8sOverview?.status || 'Unavailable'}
      </Badge>
    </div>
    <div className="dashboard-cluster-stats">
      <div>
        <span>Nodes</span>
        <strong>{k8sOverview?.nodeCount ?? '—'}</strong>
      </div>
      <div>
        <span>Running pods</span>
        <strong>{k8sOverview?.runningPods ?? '—'}</strong>
      </div>
      <div>
        <span>Failed pods</span>
        <strong className={k8sOverview?.failedPods ? 'text-rose-600 dark:text-rose-400' : ''}>
          {k8sOverview?.failedPods ?? '—'}
        </strong>
      </div>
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
            style={{
              width: `${Math.max(
                0,
                ((k8sOverview.podCount - k8sOverview.runningPods - (k8sOverview.failedPods || 0)) /
                  k8sOverview.podCount) *
                  100
              )}%`,
            }}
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
    <p className="text-xs text-op-muted leading-relaxed">
      {k8sOverview?.message ||
        (k8sOverview
          ? `${k8sOverview.podCount} total pods reported by your cluster.`
          : 'Connect a cluster to see workload health here.')}
    </p>
    <div className="dashboard-panel-footer">
      <Link to="/kubernetes">
        Cluster &amp; workloads <ArrowUpRight className="h-3.5 w-3.5" />
      </Link>
      <Link to="/kubernetes/logs">
        Pod logs <ArrowUpRight className="h-3.5 w-3.5" />
      </Link>
    </div>
  </Card>
));

DashboardClusterCard.displayName = 'DashboardClusterCard';

export const DashboardIntegrationsCard: React.FC<{ health: IntegrationHealthResponse | null }> = React.memo(({
  health,
}) => (
  <Card className="dashboard-panel dashboard-integrations">
    <div className="dashboard-panel-heading">
      <div>
        <h2>Integration status</h2>
        <p>Connection health across your providers</p>
      </div>
      <div className="dashboard-metric-icon">
        <Server className="h-4 w-4" />
      </div>
    </div>
    {health?.integrations && health.integrations.length > 0 ? (
      <div className="dashboard-integration-list">
        {health.integrations.map((integration) => (
          <div key={integration.provider} className="dashboard-integration-row">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="p-1.5 rounded-lg bg-op-raised border border-op-border shrink-0">
                {PROVIDER_ICONS[integration.provider] || <Server className="w-3.5 h-3.5 text-op-muted" />}
              </span>
              <div className="min-w-0">
                <p className="font-semibold text-xs text-op-fg truncate">
                  {PROVIDER_LABELS[integration.provider] ?? integration.provider}
                </p>
                {integration.message && (
                  <p className="text-xs text-op-muted break-words">{integration.message}</p>
                )}
              </div>
            </div>
            <StatusIndicator
              status={
                integration.status === 'CONNECTED'
                  ? 'active'
                  : integration.status === 'DISABLED'
                    ? 'inactive'
                    : 'error'
              }
              text={integration.status.toLowerCase()}
              className="shrink-0 text-xs"
            />
          </div>
        ))}
      </div>
    ) : (
      <EmptyState
        className="dashboard-empty-state"
        title="No Integrations"
        description="Health metrics are unavailable."
        icon={<Server />}
      />
    )}
  </Card>
));

DashboardIntegrationsCard.displayName = 'DashboardIntegrationsCard';

export const DashboardSkeleton: React.FC = () => (
  <div className="dashboard-overview animate-pulse" role="status" aria-label="Loading dashboard">
    <div className="dashboard-intro min-h-[176px]" />
    <div className="dashboard-filterbar h-[60px]" />
    <div className="dashboard-metrics dashboard-metrics-four">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="op-card min-h-[156px] rounded-2xl border border-op-border bg-op-surface p-5" />
      ))}
    </div>
    <div className="dashboard-primary-grid">
      <div className="dashboard-panel dashboard-releases min-h-[300px] rounded-2xl border border-op-border bg-op-surface" />
      <div className="dashboard-panel dashboard-issues min-h-[300px] rounded-2xl border border-op-border bg-op-surface" />
    </div>
  </div>
);
