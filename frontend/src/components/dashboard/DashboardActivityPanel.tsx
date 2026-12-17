import React from 'react';
import { Activity, ChevronDown } from 'lucide-react';
import { Card } from '../Card';
import { EmptyState } from '../EmptyState';
import { Timeline, type TimelineEvent } from '../Timeline';

export type ActivityFilterTab = 'ALL' | 'DEPLOYMENTS' | 'INCIDENTS' | 'LOGS';

interface DashboardActivityPanelProps {
  events: TimelineEvent[];
  counts: Record<ActivityFilterTab, number>;
  activeFilter: ActivityFilterTab;
  onFilterChange: (tab: ActivityFilterTab) => void;
  showAll: boolean;
  onToggleShowAll: () => void;
}

const TAB_LABELS: { key: ActivityFilterTab; label: string }[] = [
  { key: 'ALL', label: 'All' },
  { key: 'DEPLOYMENTS', label: 'Releases' },
  { key: 'INCIDENTS', label: 'Alerts' },
  { key: 'LOGS', label: 'Logs' },
];

export const DashboardActivityPanel: React.FC<DashboardActivityPanelProps> = React.memo(({
  events,
  counts,
  activeFilter,
  onFilterChange,
  showAll,
  onToggleShowAll,
}) => {
  return (
    <Card className="dashboard-panel dashboard-activity">
      <div className="dashboard-panel-heading flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-op-sage" />
            <h2 className="text-base font-bold text-op-fg">Recent activity</h2>
          </div>
          <p className="text-xs text-op-muted mt-0.5">Latest deployments, logs, and events</p>
        </div>

        <div className="w-full sm:w-auto grid grid-cols-4 sm:inline-flex items-center gap-1 rounded-xl border border-op-border bg-op-raised/60 p-1">
          {TAB_LABELS.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              aria-selected={activeFilter === key}
              onClick={() => onFilterChange(key)}
              className="dashboard-feed-tab"
            >
              <span>{label}</span>
              {counts[key] > 0 && (
                <span className="text-[10px] opacity-70 tabular-nums">{counts[key]}</span>
              )}
            </button>
          ))}
        </div>
      </div>

      {events.length > 0 ? (
        <div className={`dashboard-feed pt-1 ${showAll ? 'dashboard-feed-scroll' : ''}`}>
          <Timeline events={showAll ? events : events.slice(0, 5)} />
        </div>
      ) : (
        <EmptyState
          className="dashboard-empty-state"
          title="No Activity"
          description="No recent events match this filter tab."
          icon={<Activity />}
        />
      )}

      {events.length > 5 && (
        <button
          type="button"
          className="dashboard-expand"
          aria-expanded={showAll}
          onClick={onToggleShowAll}
        >
          {showAll ? 'Show less' : `Show all ${events.length} events`}
          <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showAll ? 'rotate-180' : ''}`} />
        </button>
      )}
    </Card>
  );
});

DashboardActivityPanel.displayName = 'DashboardActivityPanel';
