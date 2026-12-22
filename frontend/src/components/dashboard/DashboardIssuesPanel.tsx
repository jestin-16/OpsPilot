import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, ShieldCheck } from 'lucide-react';
import { Card } from '../Card';
import { Badge } from '../Badge';
import { EmptyState } from '../EmptyState';
import { openAiCopilot } from '../../lib/copilotEvents';
import { formatEnumLabel, matchesSeverity, type DashboardIssueItem } from '../../lib/dashboardUtils';
import { FixWithAiButton } from './FixWithAiButton';

interface DashboardIssuesPanelProps {
  issues: DashboardIssueItem[];
  showAll: boolean;
  onToggleShowAll: () => void;
}

export const DashboardIssuesPanel: React.FC<DashboardIssuesPanelProps> = React.memo(({
  issues,
  showAll,
  onToggleShowAll,
}) => {
  const visibleIssues = showAll ? issues : issues.slice(0, 5);

  return (
    <Card className="dashboard-panel dashboard-issues">
      <div className="dashboard-panel-heading">
        <div>
          <h2 className="text-base font-bold text-op-fg">Alerts &amp; incidents</h2>
          <p className="text-xs text-op-muted mt-0.5">Correlated issues prioritized for rescue</p>
        </div>
        <Link
          to="/incidents"
          className="inline-flex items-center gap-1 text-xs font-semibold text-op-accent hover:underline"
        >
          Manage incidents <ArrowUpRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {issues.length > 0 ? (
        <div className={`dashboard-feed divide-y divide-op-border ${showAll ? 'dashboard-feed-scroll' : ''}`}>
          {visibleIssues.map((issue) => {
            const sevUpper = issue.severity.toUpperCase();
            const dotClass = issue.resolved
              ? 'bg-emerald-500'
              : matchesSeverity(sevUpper, 'INFO')
                ? 'bg-sky-500'
                : matchesSeverity(sevUpper, 'WARNING')
                  ? 'bg-amber-500'
                  : 'bg-rose-500';
            const badgeVariant = issue.resolved
              ? 'success'
              : matchesSeverity(sevUpper, 'CRITICAL')
                ? 'error'
                : matchesSeverity(sevUpper, 'INFO')
                  ? 'info'
                  : 'warning';
            const incidentLink = issue.incidentId
              ? `/incidents?incident=${issue.incidentId}${issue.projectId ? `&project=${issue.projectId}` : ''}`
              : issue.projectId
                ? `/incidents?project=${issue.projectId}`
                : '/incidents';

            return (
              <div
                key={issue.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 py-3.5 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                    <Link
                      to={incidentLink}
                      className="break-words text-sm font-medium text-op-fg hover:text-op-sage transition-colors"
                    >
                      {issue.title}
                    </Link>
                  </div>
                  <p className="mt-1 pl-4 text-xs text-op-muted">
                    {issue.kind} · <span className="font-medium">{formatEnumLabel(issue.severity)}</span>
                    {issue.environment ? ` · ${issue.environment}` : ''}
                    {issue.resource ? ` · ${issue.resource}` : ''}
                    {issue.blastRadius ? ` · ${formatEnumLabel(issue.blastRadius)}` : ''}
                    {issue.alertCount && issue.alertCount > 1 ? ` (${issue.alertCount} alerts)` : ''}
                    {' · '}
                    {new Date(issue.timestamp).toLocaleDateString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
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
                  <Badge variant={badgeVariant} className="shrink-0">
                    {formatEnumLabel(issue.status)}
                  </Badge>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <EmptyState
          className="dashboard-empty-state"
          title="No matching issues"
          description="No alerts or incidents in the available results."
          icon={<ShieldCheck />}
        />
      )}

      {issues.length > 5 && (
        <button
          type="button"
          className="dashboard-expand"
          aria-expanded={showAll}
          onClick={onToggleShowAll}
        >
          {showAll ? 'Show less' : `Show all ${issues.length} issues`}
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAll ? 'rotate-180' : ''}`} />
        </button>
      )}
    </Card>
  );
});

DashboardIssuesPanel.displayName = 'DashboardIssuesPanel';
