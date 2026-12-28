import React, { useEffect, useState, useMemo, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { getNotificationDestination } from '../lib/notificationRouting';
import {
  useMarkNotificationReadMutation,
  useNotificationSummary,
} from '../hooks/useNotifications';
import { isAuthorizationError } from '../lib/notificationEvents';
import {
  LayoutDashboard,
  Rocket,
  Activity,
  FileText,
  Bell,
  LogOut,
  User as UserIcon,
  Terminal,
  Server,
  ShieldCheck,
  GitCommit,
  AlertTriangle,
  Settings,
  GitBranch,
  Layers,
  Menu,
  X,
  FolderGit2,
  BookOpen,
  Radio,
  Gauge,
  KeyRound,
  Eye,
  ChevronRight,
  Sparkles,
  Moon,
  Sun,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import { OpsPilotLogo } from './OpsPilotLogo';
import { AiCopilotDrawer } from './AiCopilotDrawer';
import { toggleAiCopilot } from '../lib/copilotEvents';
import { useOpsPilotTheme } from '../lib/theme';
import '../styles/dashboard.css';
import { canAccessRole } from '../utils/roles';
import { useProject } from '../context/ProjectContext';
import { ProjectSwitcher } from './project/ProjectSwitcher';
import { useProjectIntegrations } from '../hooks/useProjectIntegrations';
import { INTEGRATION_TYPES } from '../lib/integrationTypes';

interface NavItem {
  name: string;
  path: string;
  icon: React.ComponentType<{ className?: string }>;
  roles: readonly ('DEVELOPER' | 'DEVOPS' | 'ADMIN')[];
  badge?: string;
  badgeColor?: 'rose' | 'indigo';
}

interface NavGroup {
  title: string;
  badge?: string;
  items: NavItem[];
}

/** Global pages that follow the project chosen in the switcher. */
const SCOPED_PATHS = ['/pipelines', '/deployments', '/incidents', '/github'];

/** Roots that require exact matching so they don't incorrectly stay active on sibling sub-routes */
const EXACT_MATCH_ROOTS = ['/dashboard', '/', '/projects', '/admin', '/kubernetes', '/monitoring'];

const isItemActive = (itemPath: string, currentPath: string): boolean => {
  if (currentPath === itemPath) return true;
  if (EXACT_MATCH_ROOTS.includes(itemPath)) {
    return false;
  }
  return currentPath.startsWith(`${itemPath}/`);
};

export const SidebarLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const userId = user?.id ?? null;
  const [optimisticallyDismissedId, setOptimisticallyDismissedId] = useState<number | null>(null);
  const [dismissingId, setDismissingId] = useState<number | null>(null);
  const [dismissError, setDismissError] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try {
      const saved = localStorage.getItem('opspilot-sidebar-auto-hide');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [theme, setTheme] = useOpsPilotTheme();
  const { currentProject, currentProjectId, selectProject } = useProject();
  const { data: projectIntegrations = [] } = useProjectIntegrations(currentProjectId, false);
  const pid = currentProjectId;
  const scopeVersionRef = useRef(0);
  const activeProjectIdRef = useRef<number | null>(currentProjectId);
  const activeUserIdRef = useRef<number | null>(userId);

  const summaryQuery = useNotificationSummary(currentProjectId, {
    enabled: Boolean(user),
    refetchInterval: user && location.pathname !== '/notifications' ? 20_000 : false,
  });
  const markReadMutation = useMarkNotificationReadMutation();

  useEffect(() => {
    try {
      localStorage.setItem('opspilot-sidebar-auto-hide', String(sidebarCollapsed));
    } catch {
      // Keep the in-memory layout available when storage is disabled.
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    const projectChanged = activeProjectIdRef.current !== currentProjectId;
    const userChanged = activeUserIdRef.current !== userId;
    if (projectChanged || userChanged) {
      activeProjectIdRef.current = currentProjectId;
      activeUserIdRef.current = userId;
      scopeVersionRef.current += 1;
      setOptimisticallyDismissedId(null);
      setDismissingId(null);
      setDismissError('');
    }
  }, [currentProjectId, userId]);

  useEffect(() => {
    setMobileNavOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (isAuthorizationError(summaryQuery.error)) {
      setOptimisticallyDismissedId(null);
      setDismissingId(null);
      setDismissError('');
    }
  }, [summaryQuery.error]);

  const unreadCount = summaryQuery.isError ? 0 : (summaryQuery.data?.unreadCount ?? 0);
  const latestAiAlert = summaryQuery.isError ? null : (summaryQuery.data?.latestUnreadAiAlert ?? null);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const navGroups: NavGroup[] = useMemo(() => [
    {
      title: 'PLATFORM',
      items: [
        { name: 'Dashboard', path: '/dashboard', icon: LayoutDashboard, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const },
        { name: 'Projects', path: '/projects', icon: Layers, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const },
        { name: '3D Operations', path: '/operations', icon: Radio, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const },
      ]
    },
    ...(pid != null ? [{
      title: `${(currentProject?.name ?? currentProject?.projectName ?? 'ACTIVE PROJECT').toUpperCase()}`,
      badge: 'ACTIVE',
      items: [
        { name: 'Overview', path: `/projects/${pid}`, icon: Layers, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const },
        {
          name: 'Integrations',
          path: `/projects/${pid}/integrations`,
          icon: Server,
          roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const,
          badge: projectIntegrations.length > 0 ? `${projectIntegrations.length}` : undefined
        },
        { name: 'Unified Logs', path: `/projects/${pid}/logs`, icon: FileText, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const },
        ...INTEGRATION_TYPES.filter((t) => t.supportsLogs !== false).flatMap((t) => {
          const first = projectIntegrations.find((i) => i.provider === t.type);
          return first ? [{
            name: t.type === 'APP_LOGS' ? 'App Logs' : `${t.label} Logs`,
            path: `/projects/${pid}/logs/${first.id}`,
            icon: Terminal,
            roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const
          }] : [];
        }),
      ]
    }] : []),
    {
      title: 'DELIVERY & CI/CD',
      items: [
        { name: 'Deployments', path: '/deployments', icon: Rocket, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const },
        { name: 'CI/CD Pipelines', path: '/pipelines', icon: GitBranch, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const }
      ]
    },
    {
      title: 'KUBERNETES',
      items: [
        { name: 'Cluster & Workloads', path: '/kubernetes', icon: Server, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const },
        { name: 'Live Pod Logs', path: '/kubernetes/logs', icon: Activity, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const },
      ]
    },
    {
      title: 'CONTAINERS',
      items: [
        { name: 'Docker Containers', path: '/docker', icon: Terminal, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const }
      ]
    },
    {
      title: 'OBSERVABILITY',
      items: [
        { name: 'Live Monitoring', path: '/monitoring', icon: Activity, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const },
        { name: 'Whitebox Metrics', path: '/whitebox', icon: Gauge, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const },
        { name: 'Blackbox Probes', path: '/blackbox', icon: Eye, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const },
        { name: 'System Logs', path: '/logs', icon: FileText, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const },
        { name: 'Incidents', path: '/incidents', icon: AlertTriangle, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const }
      ]
    },
    {
      title: 'SOURCE CONTROL',
      items: [
        { name: 'GitHub Activity', path: '/github', icon: GitCommit, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const }
      ]
    },
    {
      title: 'ADMINISTRATION',
      items: [
        { name: 'Platform Governance', path: '/admin', icon: ShieldCheck, roles: ['ADMIN'] as const },
        { name: 'Project Oversight', path: '/admin/projects', icon: FolderGit2, roles: ['ADMIN'] as const },
        { name: 'Users & Access', path: '/users', icon: UserIcon, roles: ['ADMIN'] as const },
      ]
    },
    {
      title: 'SYSTEM & SETTINGS',
      items: [
        {
          name: 'Notifications',
          path: '/notifications',
          icon: Bell,
          roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const,
          badge: unreadCount > 0 ? `${unreadCount}` : undefined,
          badgeColor: 'rose'
        },
        { name: 'Platform Guide', path: '/guide', icon: BookOpen, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const },
        { name: 'Security & Auth', path: '/settings/security', icon: KeyRound, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const },
        { name: 'Preferences', path: '/profile', icon: Settings, roles: ['DEVELOPER', 'DEVOPS', 'ADMIN'] as const }
      ]
    }
  ], [pid, currentProject, projectIntegrations, unreadCount]);

  const activePage = navGroups.flatMap(group => group.items)
    .filter(item => isItemActive(item.path, location.pathname))
    .sort((a, b) => b.path.length - a.path.length)[0]?.name ?? 'Workspace';

  return (
    <div className={`dashboard-shell flex h-dvh overflow-hidden bg-op-canvas text-op-fg font-sans ${theme}`} data-theme={theme} data-sidebar-collapsed={sidebarCollapsed}>
      <a href="#dashboard-content" className="dashboard-skip-link">Skip to content</a>
      {mobileNavOpen && (
        <button 
          type="button" 
          aria-label="Close navigation" 
          onClick={() => setMobileNavOpen(false)} 
          className="fixed inset-0 z-30 bg-black/40 backdrop-blur-sm md:hidden" 
        />
      )}
      
      <aside id="dashboard-navigation" aria-label="Workspace navigation" className={`dashboard-sidebar fixed inset-y-3 left-3 z-40 flex w-[min(86vw,260px)] shrink-0 flex-col justify-between rounded-3xl border border-op-border bg-op-surface transition-[width,flex-basis,transform] duration-200 md:inset-y-3 md:left-3 md:z-40 md:m-0 md:w-[248px] ${mobileNavOpen ? 'translate-x-0' : '-translate-x-[calc(100%+1rem)] md:translate-x-0'}`}>
        
        {/* Top Brand Header */}
        <div className="shrink-0 z-20 border-b border-op-border/80">
          <div className="dashboard-brand-header flex items-center px-4 py-4 gap-2.5">
            <Link to="/dashboard" aria-label="OpsPilot dashboard" title="OpsPilot dashboard" className="flex-1 min-w-0">
              <OpsPilotLogo size={30} showWordmark variant={theme === 'dark' ? 'inverted' : 'monochrome'} />
            </Link>
            <button 
              type="button" 
              aria-label="Close navigation" 
              onClick={() => setMobileNavOpen(false)} 
              className="rounded-lg p-1.5 text-op-muted hover:bg-op-raised hover:text-op-fg md:hidden transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Navigation Items */}
        <div className="dashboard-nav-scroll min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 py-5">
          <nav className="space-y-5">
            {navGroups.map((group) => {
              const groupItems = group.items.filter((item) => canAccessRole(user?.roles, [...item.roles]));

              if (groupItems.length === 0) return null;

              return (
                <div key={group.title} className="dashboard-nav-group space-y-1">
                  <div className="dashboard-nav-group-heading flex items-center justify-between px-2 mb-1.5">
                    <span className="text-[10px] font-medium text-op-muted uppercase tracking-[0.12em] truncate">
                      {group.title}
                    </span>
                    {group.badge && (
                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-op-accent/10 text-op-accent border border-op-accent/20 uppercase tracking-wide">
                        {group.badge}
                      </span>
                    )}
                  </div>
                  <div className="space-y-0.5">
                    {groupItems.map((item) => {
                      const Icon = item.icon;
                      const isActive = isItemActive(item.path, location.pathname);

                      return (
                        <Link
                          key={item.name}
                          to={item.path}
                          aria-current={isActive ? 'page' : undefined}
                          title={item.name}
                          className={`dashboard-nav-link group flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium transition-colors duration-150 ${
                            isActive
                              ? 'bg-op-sage-soft text-op-sage'
                              : 'text-op-muted hover:bg-op-raised hover:text-op-fg'
                          }`}
                        >
                          <Icon className={`w-4 h-4 shrink-0 transition-transform duration-150 ${
                            isActive
                              ? 'text-op-sage'
                              : 'text-op-muted group-hover:text-op-fg group-hover:scale-105'
                          }`} />
                          <span className="dashboard-nav-link-copy">
                            <span className="truncate">{item.name}</span>

                            {item.badge && (
                              <span className={`shrink-0 flex items-center justify-center px-1.5 py-0.5 text-[10px] font-bold rounded-full shadow-xs ${
                                item.badgeColor === 'rose'
                                  ? 'bg-rose-500 text-white animate-pulse'
                                  : 'bg-op-raised text-op-fg border border-op-border'
                              }`}>
                                {item.badge}
                              </span>
                            )}

                            {isActive && !item.badge && (
                              <span aria-hidden="true" className="shrink-0 w-1.5 h-1.5 rounded-full bg-op-sage" />
                            )}
                          </span>
                        </Link>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>
        </div>

        {/* User Profile Footer */}
        <div className="p-3 border-t border-op-border shrink-0">
          <div className="dashboard-user-card flex items-center justify-between gap-2 p-2.5 rounded-xl bg-op-raised/60 border border-op-border hover:bg-op-raised transition-colors">
            <div className="dashboard-user-identity flex items-center gap-2.5 overflow-hidden min-w-0 flex-1">
              <div className="w-8 h-8 rounded-full bg-op-accent text-op-accent-fg flex items-center justify-center shrink-0 text-xs font-semibold shadow-xs">
                {(user?.name || user?.email || 'U').charAt(0).toUpperCase()}
              </div>
              <div className="dashboard-profile-copy min-w-0 flex-1">
                <div className="text-xs font-semibold text-op-fg truncate leading-tight">
                  {user?.name || 'User'}
                </div>
                <div className="text-[10.5px] font-medium text-op-muted truncate mt-0.5">
                  {user?.email}
                </div>
                {user?.roles?.[0] && (
                  <span className="mt-1 inline-flex items-center text-[9px] font-semibold px-1.5 py-0.5 rounded-md bg-op-sage-soft text-op-sage uppercase tracking-wider border border-op-sage/20 leading-none">
                    {user.roles[0]}
                  </span>
                )}
              </div>
            </div>
            <button
              onClick={handleLogout}
              className="p-1.5 rounded-lg text-op-muted hover:text-rose-600 hover:bg-rose-500/10 transition-colors shrink-0"
              title="Log out"
              aria-label="Log out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Viewport */}
      <main id="dashboard-content" tabIndex={-1} className="dashboard-main relative min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto min-h-full w-full max-w-[1600px] px-4 pb-8 pt-4 sm:px-6 lg:px-9">
          <header className="dashboard-topbar sticky top-4 z-30 mb-6 flex min-h-14 items-center justify-between gap-3 rounded-full border border-op-border bg-op-surface/95 px-4 sm:px-5 backdrop-blur-md">
            <div className="flex min-w-0 items-center gap-3">
              <button type="button" aria-label="Open navigation" aria-expanded={mobileNavOpen} aria-controls="dashboard-navigation" onClick={() => setMobileNavOpen(true)} className="rounded-full p-2 text-op-muted hover:bg-op-raised md:hidden">
                <Menu className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                aria-controls="dashboard-navigation"
                aria-expanded={!sidebarCollapsed}
                onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}
                className="dashboard-sidebar-toggle hidden rounded-full p-2 text-op-muted hover:bg-op-raised hover:text-op-fg md:inline-flex"
                title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              >
                {sidebarCollapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
              </button>
              <div className="hidden h-4 w-px bg-op-border sm:block" aria-hidden="true" />
              <ProjectSwitcher />
              <ChevronRight className="dashboard-crumb hidden h-3 w-3 text-op-subtle sm:block" />
              <span className="dashboard-crumb truncate text-xs font-medium">{activePage}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={toggleAiCopilot}
                className="inline-flex items-center gap-1.5 rounded-full bg-op-accent px-3 py-1.5 text-xs font-medium text-op-accent-fg hover:bg-op-accent-hover transition-colors shrink-0"
                aria-label="Open AI Copilot"
                title="Open Sovereign AIOps Copilot"
              >
                <span className="relative flex items-center justify-center">
                  <Sparkles className="h-3.5 w-3.5 text-op-accent-fg" />
                </span>
                <span className="dashboard-copilot-label hidden sm:inline">AIOps Copilot</span>
              </button>
              <Link to="/guide" className="hidden items-center gap-1.5 text-xs text-op-muted hover:text-op-fg sm:flex px-1"><BookOpen className="h-3.5 w-3.5" /> Guide</Link>
              <button
                type="button"
                className="dashboard-theme-toggle"
                onClick={() => setTheme((current) => current === 'dark' ? 'light' : 'dark')}
                aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
                aria-pressed={theme === 'light'}
                title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
              >
                {theme === 'dark' ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
                <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
              </button>
              <Link to="/notifications" aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`} className="relative rounded-full p-2 text-op-muted hover:bg-op-raised">
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-rose-500" />}
              </Link>
              <Link to="/profile" aria-label="Your profile" className="flex h-8 w-8 items-center justify-center rounded-full bg-op-sage-soft text-xs font-semibold text-op-sage">{(user?.name || user?.email || 'U').charAt(0).toUpperCase()}</Link>
            </div>
          </header>

          {/* Live AI Pipeline Failure Notification Banner */}
          {latestAiAlert && latestAiAlert.notificationId !== optimisticallyDismissedId && location.pathname !== '/notifications' && (
            <div
              role="alert"
              className="mb-5 rounded-2xl border border-rose-500/35 bg-gradient-to-r from-rose-500/10 via-op-surface to-op-raised p-3.5 text-xs shadow-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="h-4 w-4 shrink-0 text-rose-500" />
                  <span className="font-bold text-rose-500 uppercase tracking-wider text-[10px]">
                    AI Error Alert
                  </span>
                  <span className="font-semibold text-op-fg truncate">
                    {latestAiAlert.title || latestAiAlert.message}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Link
                    to={getNotificationDestination(latestAiAlert)}
                    className="rounded-lg border border-rose-500/30 bg-rose-500/15 px-2.5 py-1 font-semibold text-rose-500 hover:bg-rose-500/25 transition-colors"
                  >
                    Inspect &amp; Rectify
                  </Link>
                  <button
                    type="button"
                    disabled={dismissingId === latestAiAlert.notificationId}
                    onClick={async () => {
                      const targetId = latestAiAlert.notificationId;
                      const scopeVersion = scopeVersionRef.current;
                      const reqProjectId = currentProjectId;
                      const reqUserId = user?.id ?? null;
                      setDismissError('');
                      setDismissingId(targetId);
                      setOptimisticallyDismissedId(targetId);
                      try {
                        await markReadMutation.mutateAsync({
                          notificationId: targetId,
                          projectId: reqProjectId,
                          knownItem: latestAiAlert,
                        });
                        if (
                          scopeVersion !== scopeVersionRef.current ||
                          reqProjectId !== activeProjectIdRef.current ||
                          reqUserId !== activeUserIdRef.current
                        ) {
                          return;
                        }
                        setOptimisticallyDismissedId((cur) => (cur === targetId ? null : cur));
                      } catch {
                        if (
                          scopeVersion !== scopeVersionRef.current ||
                          reqProjectId !== activeProjectIdRef.current ||
                          reqUserId !== activeUserIdRef.current
                        ) {
                          return;
                        }
                        setOptimisticallyDismissedId((cur) => (cur === targetId ? null : cur));
                        setDismissError('Failed to dismiss alert. Please try again.');
                      } finally {
                        if (scopeVersion === scopeVersionRef.current) {
                          setDismissingId((cur) => (cur === targetId ? null : cur));
                        }
                      }
                    }}
                    className="rounded-lg border border-op-border bg-op-surface px-2 py-1 text-op-muted hover:text-op-fg disabled:opacity-50"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
              {dismissError && (
                <p className="mt-1.5 text-[11px] font-medium text-rose-500">
                  {dismissError}
                </p>
              )}
              {latestAiAlert.aiExplanation && (
                <p className="mt-1.5 text-[11px] text-op-muted line-clamp-2">
                  <strong className="text-op-fg">Cause:</strong> {latestAiAlert.aiExplanation.replace(/\*\*|`/g, '')}
                  {latestAiAlert.aiRemediation ? ` · Fix: ${latestAiAlert.aiRemediation.split('\n')[0].replace(/\*\*|`/g, '')}` : ''}
                </p>
              )}
            </div>
          )}

          {/* Active Scoped Project Notice */}
          {pid != null && SCOPED_PATHS.some((p) => location.pathname === p || location.pathname.startsWith(`${p}/`)) && (
            <div role="status" className="mb-5 flex items-center justify-between gap-3 rounded-2xl border border-op-border bg-op-surface p-3.5 text-xs font-medium text-op-fg shadow-xs">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-op-accent" />
                <span>Showing data scoped to <strong>{currentProject?.name ?? currentProject?.projectName ?? 'Active Project'}</strong>.</span>
              </div>
              <button 
                onClick={() => selectProject(null)} 
                className="rounded-xl border border-op-border bg-op-raised px-3 py-1.5 font-bold text-xs text-op-fg hover:bg-op-surface hover:border-op-accent/40 transition-colors shadow-xs"
              >
                Show all projects
              </button>
            </div>
          )}

          <div className="dashboard-page">{children}</div>
        </div>
      </main>
      <AiCopilotDrawer hideFloatingTrigger />
    </div>
  );
};
