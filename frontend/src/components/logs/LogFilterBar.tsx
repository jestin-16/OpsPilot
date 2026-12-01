import React from 'react';
import { Search, Filter, Clock } from 'lucide-react';
import { TYPE_BY_KEY } from '../../lib/integrationTypes';
import type { ProjectIntegration } from '../../services/projectApi';
import type { LogFilterState } from './logUtils';

interface LogFilterBarProps {
  value: LogFilterState;
  onChange: (next: LogFilterState) => void;
  integrations?: ProjectIntegration[];
  hideIntegration?: boolean;
}

const TIME_RANGES: Array<{ label: string; ms: number | null }> = [
  { label: 'Last 5m', ms: 5 * 60 * 1000 },
  { label: 'Last 15m', ms: 15 * 60 * 1000 },
  { label: 'Last 1h', ms: 60 * 60 * 1000 },
  { label: 'Last 24h', ms: 24 * 60 * 60 * 1000 },
  { label: 'All Time', ms: null },
];

const LOG_LEVELS = ['ALL', 'ERROR', 'WARN', 'INFO', 'DEBUG'];

export const LogFilterBar: React.FC<LogFilterBarProps> = ({
  value,
  onChange,
  integrations = [],
  hideIntegration = false,
}) => {
  const logSources = integrations.filter((i) => TYPE_BY_KEY[i.provider]?.supportsLogs !== false);

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-op-border bg-op-surface p-3 shadow-op-sm">
      {/* Search Bar */}
      <div className="relative min-w-[200px] flex-1">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-op-subtle" />
        <input
          type="text"
          placeholder="Filter logs by message or keyword..."
          value={value.q}
          onChange={(e) => onChange({ ...value, q: e.target.value })}
          className="w-full rounded-lg border border-op-border bg-op-raised py-1.5 pl-9 pr-3 text-sm text-op-fg placeholder:text-op-subtle focus:border-op-accent focus:bg-op-surface focus:outline-none focus:ring-1 focus:ring-op-accent"
        />
      </div>

      {/* Integration Selector */}
      {!hideIntegration && logSources.length > 0 && (
        <select
          value={value.integrationId ?? ''}
          onChange={(e) =>
            onChange({
              ...value,
              integrationId: e.target.value ? Number(e.target.value) : undefined,
            })
          }
          className="rounded-lg border border-op-border bg-op-raised px-3 py-1.5 text-sm text-op-fg focus:border-op-accent focus:bg-op-surface focus:outline-none"
        >
          <option value="">All Integrations</option>
          {logSources.map((i) => (
            <option key={i.id} value={i.id}>
              {i.name} ({i.provider})
            </option>
          ))}
        </select>
      )}

      {/* Log Level Selector */}
      <div className="flex items-center gap-1">
        <Filter className="h-4 w-4 text-op-subtle" />
        <select
          value={value.level}
          onChange={(e) => onChange({ ...value, level: e.target.value })}
          className="rounded-lg border border-op-border bg-op-raised px-2.5 py-1.5 text-sm font-medium text-op-fg focus:border-op-accent focus:bg-op-surface focus:outline-none"
        >
          {LOG_LEVELS.map((lvl) => (
            <option key={lvl} value={lvl}>
              {lvl === 'ALL' ? 'All Levels' : lvl}
            </option>
          ))}
        </select>
      </div>

      {/* Time Range Selector */}
      <div className="flex items-center gap-1">
        <Clock className="h-4 w-4 text-op-subtle" />
        <select
          value={value.rangeMs === null ? 'null' : String(value.rangeMs)}
          onChange={(e) =>
            onChange({
              ...value,
              rangeMs: e.target.value === 'null' ? null : Number(e.target.value),
            })
          }
          className="rounded-lg border border-op-border bg-op-raised px-2.5 py-1.5 text-sm text-op-fg focus:border-op-accent focus:bg-op-surface focus:outline-none"
        >
          {TIME_RANGES.map((r) => (
            <option key={r.label} value={r.ms === null ? 'null' : String(r.ms)}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};
