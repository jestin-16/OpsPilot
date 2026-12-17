import React from 'react';
import { Filter, ChevronDown, Search, X } from 'lucide-react';
import { Dropdown } from '../Dropdown';
import type { Project } from '../../services/api';
import { PROVIDER_LABELS, SEVERITY_LABELS } from '../../lib/dashboardUtils';
import { PROVIDER_ICONS } from './providerIcons';

const FilterTrigger: React.FC<{ label: string; active?: boolean }> = ({ label, active = false }) => (
  <button
    type="button"
    className={`group flex min-h-9 min-w-[150px] items-center justify-between gap-2.5 rounded-[10px] border px-3 py-1.5 text-left text-xs font-medium transition-colors duration-150 active:scale-[0.98] ${
      active
        ? 'border-op-sage/50 bg-op-sage-soft/60 text-op-fg'
        : 'border-op-border bg-op-surface text-op-fg hover:bg-op-raised hover:border-op-border-strong'
    }`}
  >
    <span className="truncate">{label}</span>
    <ChevronDown className="w-3.5 h-3.5 text-op-muted shrink-0 transition-transform duration-200 group-hover:translate-y-0.5" />
  </button>
);

interface DashboardFilterBarProps {
  projects: Project[];
  filterProject: string;
  filterProvider: string;
  filterSeverity: string;
  searchQuery: string;
  onProjectChange: (value: string) => void;
  onProviderChange: (value: string) => void;
  onSeverityChange: (value: string) => void;
  onSearchChange: (value: string) => void;
  onResetFilters: () => void;
  filteredResourceCount: number;
  totalResourceCount: number;
}

export const DashboardFilterBar: React.FC<DashboardFilterBarProps> = React.memo(({
  projects,
  filterProject,
  filterProvider,
  filterSeverity,
  searchQuery,
  onProjectChange,
  onProviderChange,
  onSeverityChange,
  onSearchChange,
  onResetFilters,
  filteredResourceCount,
  totalResourceCount,
}) => {
  const hasActiveFilters =
    filterProject !== 'ALL' ||
    filterProvider !== 'ALL' ||
    filterSeverity !== 'ALL' ||
    searchQuery.trim().length > 0;

  return (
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
              label={
                filterProject === 'ALL'
                  ? 'All Projects'
                  : projects.find((p) => p.id.toString() === filterProject)?.projectName || 'Select Project'
              }
            />
          }
          items={[
            { key: 'ALL', label: 'All Projects', onClick: () => onProjectChange('ALL') },
            ...projects.map((p) => ({
              key: p.id.toString(),
              label: p.projectName,
              onClick: () => onProjectChange(p.id.toString()),
            })),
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
            { key: 'ALL', label: 'All Providers', onClick: () => onProviderChange('ALL') },
            ...Object.entries(PROVIDER_LABELS).map(([key, label]) => ({
              key,
              label,
              icon: PROVIDER_ICONS[key],
              onClick: () => onProviderChange(key),
            })),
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
            { key: 'ALL', label: 'All Severities', onClick: () => onSeverityChange('ALL') },
            ...Object.entries(SEVERITY_LABELS).map(([key, label]) => ({
              key,
              label,
              onClick: () => onSeverityChange(key),
            })),
          ]}
        />

        <div className="relative flex-1 min-w-[180px] sm:flex-initial sm:w-52">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-op-muted" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search releases, issues..."
            aria-label="Search dashboard"
            className="h-[38px] w-full rounded-[10px] border border-op-border bg-op-surface pl-8 pr-7 text-xs text-op-fg placeholder:text-op-muted focus:border-op-sage focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-op-muted hover:text-op-fg"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={onResetFilters}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-op-muted hover:text-op-fg hover:bg-op-raised border border-dashed border-op-border transition-colors"
          >
            <X className="w-3 h-3" /> Reset Filters
          </button>
        )}
      </div>

      <div className="text-xs text-op-muted px-0.5 tabular-nums">
        Showing <span className="font-semibold text-op-fg">{filteredResourceCount}</span> of {totalResourceCount} resources
      </div>
    </div>
  );
});

DashboardFilterBar.displayName = 'DashboardFilterBar';
