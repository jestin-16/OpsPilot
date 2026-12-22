import React from 'react';
import { Activity, CheckCircle2, Layers, ShieldCheck } from 'lucide-react';
import { Card } from '../Card';
import { MetricSparkline } from './MetricSparkline';
import type { IncidentSummary, PipelineSummary, ResourceSummary } from '../../lib/dashboardUtils';

interface DashboardKpiGridProps {
  unavailable: string[];
  workloadCount: number;
  resourceSummary: ResourceSummary;
  incidentSummary: IncidentSummary;
  pipelineSummary: PipelineSummary;
}

export const DashboardKpiGrid: React.FC<DashboardKpiGridProps> = React.memo(({
  unavailable,
  workloadCount,
  resourceSummary,
  incidentSummary,
  pipelineSummary,
}) => {
  const { healthy, warning, critical, healthPercent } = resourceSummary;
  const { openCount, resolvedCount, hasOpenIncident, highestBlastScore } = incidentSummary;
  const { total, successCount, successRate, outcomeSeries } = pipelineSummary;

  const resourcesMissing = unavailable.includes('resources');
  const incidentsMissing = unavailable.includes('incidents');
  const hasAlerts = critical > 0 || hasOpenIncident;

  return (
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
            {resourcesMissing ? '—' : workloadCount}
          </div>
        </div>
        <div className="mt-auto pt-3 space-y-2">
          <p className="text-xs text-op-muted">
            {resourcesMissing ? 'Resource data unavailable' : 'Registered resources matching filters'}
          </p>
        </div>
      </Card>

      <Card className="flex flex-col">
        <div className="dashboard-metric-heading">
          <span className="text-xs font-medium text-op-muted">Healthy workloads</span>
          <div className="dashboard-metric-icon !bg-emerald-500/15 !text-emerald-600 dark:!text-emerald-400">
            <CheckCircle2 className="w-4 h-4" />
          </div>
        </div>
        <div className="flex min-h-12 items-center justify-between gap-3">
          <div className="text-3xl font-semibold text-emerald-600 dark:text-emerald-400 tracking-tight tabular-nums">
            {resourcesMissing ? '—' : healthy}
          </div>
          {workloadCount > 0 && <MetricSparkline
            type="gauge"
            value={healthPercent}
            color="#10b981"
            className="shrink-0"
          />}
        </div>
        <div className="mt-auto pt-3">
          <p className="text-xs text-op-muted">
            {resourcesMissing ? 'Health unavailable' : `${warning} ${warning === 1 ? 'warning' : 'warnings'} · ${critical} critical`}
          </p>
        </div>
      </Card>

      <Card className="flex flex-col">
        <div className="dashboard-metric-heading">
          <span className="text-xs font-medium text-op-muted">Active incidents</span>
          <div className={`dashboard-metric-icon ${
            hasAlerts
              ? '!bg-rose-500/15 !text-rose-600 dark:!text-rose-400'
              : '!bg-emerald-500/15 !text-emerald-600 dark:!text-emerald-400'
          }`}>
            <ShieldCheck className="w-4 h-4" />
          </div>
        </div>
        <div className="flex min-h-12 items-center justify-between gap-3">
          <div className="text-3xl font-semibold text-op-fg tracking-tight tabular-nums">
            {incidentsMissing ? '—' : openCount}
          </div>
          {!incidentsMissing && <MetricSparkline
            type="radar"
            value={openCount}
            className="shrink-0"
          />}
        </div>
        <div className="mt-auto pt-3">
          <p className="text-xs text-op-muted">
            {incidentsMissing ? 'Incidents unavailable' : highestBlastScore > 0
              ? `Max blast score ${highestBlastScore} · ${resolvedCount} resolved`
              : `${resolvedCount} resolved recently`}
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
          <span className="text-3xl font-semibold text-op-fg tracking-tight tabular-nums">{total ? `${successRate}%` : '—'}</span>
          <span className="text-xs text-op-muted font-mono tabular-nums text-right">{total ? `${successCount}/${total} completed runs` : unavailable.includes('pipelines') ? 'Runs unavailable' : 'No recorded outcomes'}</span>
        </div>
        <div className="mt-auto pt-3 flex items-center gap-3">
          <div className="h-1.5 flex-1 min-w-[48px] bg-op-border/60 rounded-full overflow-hidden">
            <div
              className="h-full bg-op-sage rounded-full transition-all duration-500"
              style={{ width: `${successRate}%` }}
            />
          </div>
          {total > 0 && <MetricSparkline
            type="bars"
            value={successRate}
            series={outcomeSeries}
            color="#526c57"
          />}
        </div>
      </Card>
    </div>
  );
});

DashboardKpiGrid.displayName = 'DashboardKpiGrid';
