import React from 'react';
import { Link, NavLink } from 'react-router-dom';
import { AlertCircle, FolderGit2 } from 'lucide-react';
import { useProject } from '../../context/ProjectContext';

const ENV_STYLES: Record<string, string> = {
  dev: 'border-sky-500/30 bg-sky-500/10 text-sky-600 dark:text-sky-400',
  staging: 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400',
  prod: 'border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400',
};

const tabCls = ({ isActive }: { isActive: boolean }) =>
  `rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
    isActive
      ? 'bg-op-accent text-op-accent-fg shadow-op-sm'
      : 'text-op-muted hover:bg-op-surface hover:text-op-fg'
  }`;

interface Props {
  projectId: number;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children?: React.ReactNode;
}

/** Page header shared by every project-scoped page: project name, environment and section tabs. */
export const ProjectHeader: React.FC<Props> = ({ projectId, title, subtitle, actions, children }) => {
  const { currentProject, projectsLoading } = useProject();
  const base = `/projects/${projectId}`;
  const name = currentProject?.name ?? currentProject?.projectName;
  return (
    <header className="space-y-4">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <nav aria-label="Breadcrumb" className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-op-subtle">
            <Link to="/projects" className="transition-colors hover:text-op-accent">Projects</Link>
            <span>/</span>
            <Link to={base} className="inline-flex items-center gap-1 transition-colors hover:text-op-accent"><FolderGit2 className="h-3 w-3" />{projectsLoading ? '…' : name ?? `Project ${projectId}`}</Link>
          </nav>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-op-fg">{title}</h1>
            {currentProject?.environment && (
              <span className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${ENV_STYLES[currentProject.environment] ?? 'border-op-border bg-op-raised text-op-muted'}`}>{currentProject.environment}</span>
            )}
          </div>
          {subtitle && <p className="mt-1 text-sm font-medium text-op-muted">{subtitle}</p>}
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      <nav aria-label="Project sections" className="inline-flex flex-wrap gap-1 rounded-xl border border-op-border bg-op-raised p-1">
        <NavLink end to={base} className={tabCls}>Overview</NavLink>
        <NavLink to={`${base}/integrations`} className={tabCls}>Integrations</NavLink>
        <NavLink end to={`${base}/logs`} className={tabCls}>Logs</NavLink>
        <NavLink to={`${base}/details`} className={tabCls}>Deployments &amp; pipelines</NavLink>
      </nav>
      {children}
    </header>
  );
};

export const ErrorBanner: React.FC<{ message: string; onRetry?: () => void }> = ({ message, onRetry }) => (
  <div role="alert" className="flex items-center gap-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3.5 text-sm text-rose-700 dark:text-rose-300">
    <AlertCircle className="h-4 w-4 shrink-0" />
    <span className="flex-1">{message}</span>
    {onRetry && <button type="button" onClick={onRetry} className="rounded-md border border-rose-500/30 bg-op-surface px-2.5 py-1 text-xs font-semibold text-op-fg hover:bg-op-raised">Retry</button>}
  </div>
);
