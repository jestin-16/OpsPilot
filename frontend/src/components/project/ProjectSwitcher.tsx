import React, { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ChevronsUpDown,
  Plus,
  Check,
  Search,
  Layers,
  ArrowUpRight,
} from 'lucide-react';
import { useProject } from '../../context/ProjectContext';
import { CreateProjectModal } from './CreateProjectModal';

export const ProjectSwitcher: React.FC = () => {
  const { projects, projectsLoading, projectsError, currentProject, selectProject } = useProject();
  const navigate = useNavigate();
  const location = useLocation();

  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      if (projects.length > 0) {
        setTimeout(() => searchInputRef.current?.focus(), 40);
      }
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, projects.length]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  const handleSelectProject = (projectId: number | null) => {
    selectProject(projectId);
    setIsOpen(false);
    setSearch('');

    if (['/dashboard', '/monitoring', '/notifications', '/github', '/operations'].includes(location.pathname)) return;
    if (projectId === null) {
      navigate('/projects');
      return;
    }

    const subMatch = location.pathname.match(/^\/projects\/\d+(\/(?:integrations|logs|details))/);
    navigate(`/projects/${projectId}${subMatch ? subMatch[1] : ''}`);
  };

  const filteredProjects = projects.filter((p) => {
    const name = (p.name ?? p.projectName ?? '').toLowerCase();
    const env = (p.environment ?? '').toLowerCase();
    const q = search.toLowerCase();
    return name.includes(q) || env.includes(q);
  });

  const getEnvLabel = (env?: string) => {
    if (!env) return null;
    const lower = env.toLowerCase();
    const code = lower === 'prod' || lower === 'production' ? 'PROD' : lower === 'staging' ? 'STG' : 'DEV';
    return (
      <span className="shrink-0 rounded px-1.5 py-0.5 text-[9.5px] font-mono font-semibold uppercase tracking-wide bg-op-raised text-op-muted border border-op-border">
        {code}
      </span>
    );
  };

  const activeName = currentProject ? (currentProject.name ?? currentProject.projectName) : null;

  return (
    <div className="project-switcher-shell relative inline-flex items-center" ref={dropdownRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        disabled={projectsLoading}
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        aria-label={activeName ? `Project scope: ${activeName}` : 'Project scope: All Projects'}
        title={activeName ? `Scoped to ${activeName} — click to switch` : 'Switch project scope'}
        className={`inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-xs transition-colors ${
          isOpen
            ? 'bg-op-raised text-op-fg'
            : 'text-op-muted hover:bg-op-raised hover:text-op-fg'
        }`}
      >
        {activeName ? (
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" aria-hidden="true" />
        ) : (
          <Layers className="h-3.5 w-3.5 shrink-0 text-op-muted" />
        )}

        <span className={`max-w-[140px] sm:max-w-[190px] truncate font-medium ${activeName ? 'text-op-fg' : ''}`}>
          {projectsLoading
            ? 'Loading...'
            : projectsError
            ? 'Projects unavailable'
            : activeName ?? 'All Projects'}
        </span>

        {currentProject && getEnvLabel(currentProject.environment)}
        {!currentProject && projects.length > 0 && (
          <span className="hidden sm:inline-flex text-[10px] font-mono text-op-subtle tabular-nums">
            ({projects.length})
          </span>
        )}

        <ChevronsUpDown className={`h-3 w-3 shrink-0 text-op-subtle transition-transform duration-150 ${isOpen ? 'text-op-fg' : ''}`} />
      </button>

      {isOpen && (
        <div
          role="listbox"
          aria-label="Project scope options"
          className="absolute left-0 top-[calc(100%+10px)] z-50 w-72 max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-op-border bg-op-surface shadow-[0_18px_42px_-12px_rgba(0,0,0,0.28)]"
        >
          {/* Header / Search */}
          {projects.length > 0 ? (
            <div className="flex items-center gap-2 border-b border-op-border px-3.5 py-2.5">
              <Search className="h-3.5 w-3.5 shrink-0 text-op-subtle" />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Find project..."
                className="w-full border-0 bg-transparent p-0 text-xs font-medium text-op-fg placeholder:text-op-subtle outline-none"
              />
              <span className="text-[10px] font-mono text-op-subtle">ESC</span>
            </div>
          ) : (
            <div className="flex items-center justify-between border-b border-op-border px-3.5 py-2.5">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-op-subtle">
                Project Scope
              </span>
              <span className="text-[10px] font-mono text-op-subtle">ESC</span>
            </div>
          )}

          {/* Scope list */}
          <div className="max-h-60 overflow-y-auto p-1.5 space-y-0.5">
            <button
              type="button"
              onClick={() => handleSelectProject(null)}
              className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${
                currentProject === null
                  ? 'bg-op-raised font-semibold text-op-fg'
                  : 'text-op-muted hover:bg-op-raised/60 hover:text-op-fg'
              }`}
            >
              <span className="flex items-center gap-2.5 truncate">
                <Layers className="h-3.5 w-3.5 shrink-0 text-op-muted" />
                <span>
                  <span className="block leading-tight">All Projects</span>
                  <span className="block text-[10.5px] font-normal text-op-subtle">
                    Global telemetry &amp; pipelines
                  </span>
                </span>
              </span>
              {currentProject === null && <Check className="h-3.5 w-3.5 shrink-0 text-op-sage" />}
            </button>

            {projects.length > 0 && (
              <div className="pt-1 mt-1 border-t border-op-border/70 space-y-0.5">
                {filteredProjects.length === 0 ? (
                  <div className="px-2.5 py-3 text-center text-xs text-op-subtle">
                    No project matching &ldquo;{search}&rdquo;
                  </div>
                ) : (
                  filteredProjects.map((p) => {
                    const isSelected = currentProject?.id === p.id;
                    const pName = p.name ?? p.projectName;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => handleSelectProject(p.id)}
                        className={`flex w-full items-center justify-between rounded-xl px-2.5 py-2 text-left text-xs transition-colors ${
                          isSelected
                            ? 'bg-op-raised font-semibold text-op-fg'
                            : 'text-op-fg hover:bg-op-raised/60'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5 truncate">
                          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-op-sage-soft text-[10px] font-bold text-op-sage">
                            {pName.charAt(0).toUpperCase()}
                          </span>
                          <span className="truncate">{pName}</span>
                        </span>
                        <span className="ml-2 flex shrink-0 items-center gap-1.5">
                          {getEnvLabel(p.environment)}
                          {isSelected && <Check className="h-3.5 w-3.5 text-op-sage" />}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-between border-t border-op-border bg-op-raised/40 px-2 py-1.5">
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                setCreating(true);
              }}
              aria-label="Create new project"
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-op-fg transition-colors hover:bg-op-surface"
            >
              <Plus className="h-3.5 w-3.5 text-op-sage" />
              <span>New project</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIsOpen(false);
                navigate('/projects');
              }}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium text-op-muted transition-colors hover:bg-op-surface hover:text-op-fg"
            >
              <span>All projects</span>
              <ArrowUpRight className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}

      <CreateProjectModal isOpen={creating} onClose={() => setCreating(false)} />
    </div>
  );
};
