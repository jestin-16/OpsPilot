import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, ExternalLink, Rocket } from 'lucide-react';
import { Card } from '../Card';
import { Badge } from '../Badge';
import { EmptyState } from '../EmptyState';
import { Table, type Column } from '../Table';
import type { Deployment } from '../../services/api';
import { deploymentStatusVariant } from '../../lib/deployments';
import { formatEnumLabel } from '../../lib/dashboardUtils';

interface DashboardReleasesPanelProps {
  deployments: Deployment[];
  showAll: boolean;
  onToggleShowAll: () => void;
}

export const DashboardReleasesPanel: React.FC<DashboardReleasesPanelProps> = React.memo(({
  deployments,
  showAll,
  onToggleShowAll,
}) => {
  const columns = useMemo<Column<Deployment>[]>(() => [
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
      ),
    },
    {
      key: 'version',
      header: 'Version',
      render: (d) => (
        <Link
          to={`/deployments/${d.id}`}
          className="inline-flex items-center gap-1 hover:opacity-85 transition-opacity"
          title="Open release intelligence & logs"
        >
          <Badge variant="neutral" className="font-mono text-[11px] hover:border-op-sage/60">
            {d.version}
          </Badge>
        </Link>
      ),
    },
    {
      key: 'environment',
      header: 'Environment',
      render: (d) => (
        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium capitalize border ${
          d.environment === 'production'
            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
            : d.environment === 'staging'
              ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30'
              : 'bg-sky-500/15 text-sky-800 dark:text-sky-300 border-sky-500/30'
        }`}>
          {d.environment}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (d) => (
        <Badge variant={deploymentStatusVariant(d.status)}>
          {formatEnumLabel(d.status)}
        </Badge>
      ),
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
      ),
    },
    {
      key: 'deployedAt',
      header: 'Deployed',
      render: (d) => (
        <span className="text-xs text-op-muted whitespace-nowrap">
          {new Date(d.deployedAt).toLocaleDateString([], {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })}
        </span>
      ),
    },
  ], []);

  return (
    <Card className="dashboard-panel dashboard-releases">
      <div className="dashboard-panel-heading">
        <div>
          <h2 className="text-base font-bold text-op-fg">Recent deployments</h2>
          <p className="text-xs text-op-muted mt-0.5">Live release status &amp; insights across environments</p>
        </div>
        <Link
          to="/deployments"
          className="inline-flex items-center gap-1 text-xs font-semibold text-op-accent hover:underline"
        >
          View all releases <ArrowUpRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {deployments.length > 0 ? (
        <Table
          data={showAll ? deployments : deployments.slice(0, 5)}
          columns={columns}
          keyExtractor={(d) => d.id}
        />
      ) : (
        <EmptyState
          className="dashboard-empty-state"
          title="No Deployments Found"
          description="No deployments match your active filters."
          icon={<Rocket />}
        />
      )}

      {deployments.length > 5 && (
        <button
          type="button"
          className="dashboard-expand"
          aria-expanded={showAll}
          onClick={onToggleShowAll}
        >
          {showAll ? 'Show less' : `Show all ${deployments.length} releases`}
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAll ? 'rotate-180' : ''}`} />
        </button>
      )}
    </Card>
  );
});

DashboardReleasesPanel.displayName = 'DashboardReleasesPanel';
