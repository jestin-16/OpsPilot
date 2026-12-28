import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { SidebarLayout } from '../components/SidebarLayout';
import { type NotificationItemDto } from '../services/api';
import { useProject } from '../context/ProjectContext';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Bell,
  Box,
  Check,
  CheckCheck,
  ExternalLink,
  FileText,
  GitBranch,
  Globe,
  RefreshCw,
  Rocket,
  Search,
  Server,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { errorMessage } from '../services/projectApi';
import { openAiCopilot } from '../lib/copilotEvents';
import { RichInlineText } from '../components/git/PipelineLogInspector';
import {
  classifyTool,
  getGuidedRemediationPath,
  getIncidentInvestigationPath,
  type NotificationToolIconKey,
  type NotificationToolTab,
} from '../lib/notificationRouting';
import {
  NOTIFICATION_DEFAULT_PAGE_SIZE,
  useAnalyzeNotificationMutation,
  useIncidentGroupNotifications,
  useMarkAllNotificationsReadMutation,
  useMarkNotificationReadMutation,
  useNotificationFeed,
  useNotificationSummary,
  useOptionalNotificationUserId,
} from '../hooks/useNotifications';
import { getNotificationErrorStatus, isAuthorizationError } from '../lib/notificationEvents';

type ToolTab = NotificationToolTab;

const SEARCH_DEBOUNCE_MS = 300;

function renderToolIcon(iconKey: NotificationToolIconKey): React.ReactNode {
  switch (iconKey) {
    case 'cicd':
      return <GitBranch className="h-3.5 w-3.5" />;
    case 'kubernetes':
      return <Server className="h-3.5 w-3.5" />;
    case 'docker':
      return <Box className="h-3.5 w-3.5" />;
    case 'blackbox':
      return <Globe className="h-3.5 w-3.5" />;
    case 'deployments':
      return <Rocket className="h-3.5 w-3.5" />;
    case 'metrics':
      return <Activity className="h-4 w-4" />;
    case 'logs':
      return <FileText className="h-3.5 w-3.5" />;
  }
}

export const NotificationCenter: React.FC = () => {
  const { currentProject, currentProjectId } = useProject();
  const userId = useOptionalNotificationUserId();

  const [activeTab, setActiveTab] = useState<ToolTab>('all');
  const [groupByIncident, setGroupByIncident] = useState(true);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedQueueId, setSelectedQueueId] = useState<number | null>(null);
  const [activeGroupMemberId, setActiveGroupMemberId] = useState<number | null>(null);
  const [analyzingId, setAnalyzingId] = useState<number | null>(null);
  const [actionError, setActionError] = useState('');
  const [manualRefreshing, setManualRefreshing] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const pendingScrollTopRef = useRef<number | null>(null);
  const scopeVersionRef = useRef(0);
  const activeProjectIdRef = useRef<number | null>(currentProjectId);
  const activeUserIdRef = useRef<number | null>(userId);

  // Debounce server-side search by ~300ms.
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === debouncedSearch) return;
    const timer = setTimeout(() => {
      setDebouncedSearch(trimmed);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput, debouncedSearch]);

  const filterResetKey = `${userId ?? 'anon'}|${currentProjectId ?? 'all'}|${activeTab}|${unreadOnly ? '1' : '0'}|${debouncedSearch}|${groupByIncident ? '1' : '0'}`;

  useEffect(() => {
    if (activeProjectIdRef.current !== currentProjectId || activeUserIdRef.current !== userId) {
      activeProjectIdRef.current = currentProjectId;
      activeUserIdRef.current = userId;
      scopeVersionRef.current += 1;
      setAnalyzingId(null);
      setActionError('');
      setManualRefreshing(false);
    }
  }, [currentProjectId, userId]);

  useEffect(() => {
    setSelectedQueueId(null);
    setActiveGroupMemberId(null);
    setActionError('');
    pendingScrollTopRef.current = null;
    if (listRef.current) {
      listRef.current.scrollTop = 0;
    }
  }, [filterResetKey]);

  const summaryQuery = useNotificationSummary(currentProjectId, {
    refetchInterval: 15_000,
  });

  const feed = useNotificationFeed({
    projectId: currentProjectId,
    limit: NOTIFICATION_DEFAULT_PAGE_SIZE,
    unreadOnly,
    tool: activeTab,
    search: debouncedSearch,
    groupByIncident,
    refetchInterval: 15_000,
  });

  const markReadMutation = useMarkNotificationReadMutation();
  const markAllReadMutation = useMarkAllNotificationsReadMutation();
  const analyzeMutation = useAnalyzeNotificationMutation();

  // Preserve scroll position when appending older pages via Load more.
  useLayoutEffect(() => {
    if (pendingScrollTopRef.current != null && listRef.current) {
      listRef.current.scrollTop = pendingScrollTopRef.current;
      pendingScrollTopRef.current = null;
    }
  }, [feed.items.length]);

  // Keep selection anchored on an existing row during refreshes; select first row when empty/reset.
  useEffect(() => {
    if (feed.items.length === 0) {
      setSelectedQueueId(null);
      setActiveGroupMemberId(null);
      return;
    }
    if (
      selectedQueueId == null ||
      !feed.items.some((item) => item.notificationId === selectedQueueId)
    ) {
      setSelectedQueueId(feed.items[0].notificationId);
      setActiveGroupMemberId(null);
    }
  }, [feed.items, selectedQueueId]);

  const selectedQueueItem: NotificationItemDto | null = useMemo(() => {
    if (feed.items.length === 0) return null;
    return (
      feed.items.find((item) => item.notificationId === selectedQueueId) ??
      feed.items[0]
    );
  }, [feed.items, selectedQueueId]);

  const isGroupedSelected = Boolean(
    groupByIncident &&
      selectedQueueItem &&
      selectedQueueItem.projectId != null &&
      selectedQueueItem.incidentId != null &&
      (selectedQueueItem.groupCount ?? 1) > 1,
  );

  const groupFeed = useIncidentGroupNotifications({
    projectId: isGroupedSelected ? (selectedQueueItem?.projectId ?? null) : null,
    incidentId: isGroupedSelected ? (selectedQueueItem?.incidentId ?? null) : null,
    limit: NOTIFICATION_DEFAULT_PAGE_SIZE,
    unreadOnly,
    tool: activeTab,
    search: debouncedSearch,
    enabled: isGroupedSelected,
  });

  const activeGroupMembers = useMemo(() => {
    if (!selectedQueueItem) return [];
    if (!isGroupedSelected) return [selectedQueueItem];
    if (groupFeed.items.length === 0) return [selectedQueueItem];
    return groupFeed.items;
  }, [selectedQueueItem, isGroupedSelected, groupFeed.items]);

  const selected: NotificationItemDto | null = useMemo(() => {
    if (!selectedQueueItem) return null;
    if (!isGroupedSelected || activeGroupMemberId == null) return selectedQueueItem;
    return (
      activeGroupMembers.find((item) => item.notificationId === activeGroupMemberId) ??
      selectedQueueItem
    );
  }, [selectedQueueItem, isGroupedSelected, activeGroupMemberId, activeGroupMembers]);

  const summary = summaryQuery.data;
  const tabCounts: Record<ToolTab, number> = useMemo(
    () => ({
      all: summary?.totalCount ?? 0,
      cicd: summary?.toolCounts?.cicd ?? 0,
      kubernetes: summary?.toolCounts?.kubernetes ?? 0,
      docker: summary?.toolCounts?.docker ?? 0,
      blackbox: summary?.toolCounts?.blackbox ?? 0,
      logs: summary?.toolCounts?.logs ?? 0,
      deployments: summary?.toolCounts?.deployments ?? 0,
      metrics: summary?.toolCounts?.metrics ?? 0,
    }),
    [summary],
  );
  const unreadCount = summary?.unreadCount ?? 0;

  const markAllScopeLabel =
    currentProjectId != null
      ? `${currentProject?.name ?? currentProject?.projectName ?? `project #${currentProjectId}`} + global`
      : 'all authorized';

  const handleRefresh = async () => {
    setManualRefreshing(true);
    setActionError('');
    try {
      await Promise.all([summaryQuery.refetch(), feed.refetch()]);
    } finally {
      setManualRefreshing(false);
    }
  };

  const handleLoadMore = async () => {
    if (listRef.current) {
      pendingScrollTopRef.current = listRef.current.scrollTop;
    }
    await feed.loadMore();
  };

  const handleMarkRead = async (item: NotificationItemDto) => {
    const scopeVersion = scopeVersionRef.current;
    const reqProjectId = currentProjectId;
    const reqUserId = userId;
    setActionError('');
    try {
      await markReadMutation.mutateAsync({
        notificationId: item.notificationId,
        projectId: reqProjectId,
        knownItem: item,
      });
    } catch (err) {
      if (
        scopeVersion === scopeVersionRef.current &&
        reqProjectId === activeProjectIdRef.current &&
        reqUserId === activeUserIdRef.current
      ) {
        setActionError(errorMessage(err, 'Failed to update notification'));
      }
    }
  };

  const handleMarkAllRead = async () => {
    const scopeVersion = scopeVersionRef.current;
    const reqProjectId = currentProjectId;
    const reqUserId = userId;
    setActionError('');
    try {
      await markAllReadMutation.mutateAsync({ projectId: reqProjectId });
    } catch (err) {
      if (
        scopeVersion === scopeVersionRef.current &&
        reqProjectId === activeProjectIdRef.current &&
        reqUserId === activeUserIdRef.current
      ) {
        setActionError(errorMessage(err, 'Failed to mark all as read'));
      }
    }
  };

  const handleAnalyzeNotification = async (id: number) => {
    const scopeVersion = scopeVersionRef.current;
    const reqProjectId = currentProjectId;
    const reqUserId = userId;
    setAnalyzingId(id);
    setActionError('');
    try {
      await analyzeMutation.mutateAsync({
        notificationId: id,
        projectId: reqProjectId,
      });
    } catch (err) {
      if (
        scopeVersion === scopeVersionRef.current &&
        reqProjectId === activeProjectIdRef.current &&
        reqUserId === activeUserIdRef.current
      ) {
        setActionError(errorMessage(err, 'AI analysis unavailable for this alert right now.'));
      }
    } finally {
      if (
        scopeVersion === scopeVersionRef.current &&
        reqProjectId === activeProjectIdRef.current &&
        reqUserId === activeUserIdRef.current
      ) {
        setAnalyzingId((current) => (current === id ? null : current));
      }
    }
  };

  const handleResetFilters = () => {
    setUnreadOnly(false);
    setActiveTab('all');
    setSearchInput('');
    setDebouncedSearch('');
  };

  const toolTabs: { key: ToolTab; label: string; icon: React.ReactNode }[] = [
    { key: 'all', label: 'All Alerts', icon: <Bell className="h-3.5 w-3.5" /> },
    { key: 'cicd', label: 'CI/CD & Git', icon: <GitBranch className="h-3.5 w-3.5" /> },
    { key: 'kubernetes', label: 'Kubernetes', icon: <Server className="h-3.5 w-3.5" /> },
    { key: 'docker', label: 'Docker', icon: <Box className="h-3.5 w-3.5" /> },
    { key: 'blackbox', label: 'Probes', icon: <Globe className="h-3.5 w-3.5" /> },
    { key: 'logs', label: 'Logs & Alerts', icon: <Activity className="h-3.5 w-3.5" /> },
    { key: 'metrics', label: 'Metrics', icon: <Activity className="h-3.5 w-3.5" /> },
    { key: 'deployments', label: 'Deployments', icon: <Rocket className="h-3.5 w-3.5" /> },
  ];

  const feedAuthError = isAuthorizationError(feed.error);
  const summaryAuthError = isAuthorizationError(summaryQuery.error);
  const hasAuthError = feedAuthError || summaryAuthError;
  const authErrorObject = feedAuthError ? feed.error : summaryQuery.error;
  const authErrorStatus = getNotificationErrorStatus(authErrorObject);

  useEffect(() => {
    if (hasAuthError) {
      setSelectedQueueId(null);
      setActiveGroupMemberId(null);
      setAnalyzingId(null);
      setActionError('');
    }
  }, [hasAuthError]);

  const feedErrorMessage = feed.isError
    ? errorMessage(
        feed.error,
        feedAuthError
          ? 'You do not have access to this project.'
          : 'Could not fetch notifications. Check connection.',
      )
    : '';
  const summaryErrorMessage = summaryQuery.isError
    ? errorMessage(
        summaryQuery.error,
        summaryAuthError
          ? 'You do not have access to this project.'
          : 'Could not refresh notification counts.',
      )
    : '';
  const bannerError =
    actionError ||
    (feed.items.length > 0 ? feedErrorMessage : '') ||
    (!feed.isError && summaryQuery.isError ? summaryErrorMessage : '');
  const selectedMeta = selected ? classifyTool(selected) : null;
  const hasFilters = Boolean(unreadOnly || activeTab !== 'all' || searchInput.trim() || debouncedSearch);
  const showRefreshing = manualRefreshing || (feed.isRefetching && !feed.isLoading);

  return (
    <SidebarLayout>
      <div className="github-activity-page dashboard-page">
        <div className="github-activity-main">
          {/* Flat Editorial Header aligned 1:1 with topbar */}
          <header className="github-activity-header flex-wrap">
            <div className="github-activity-heading">
              <div className="github-activity-mark">
                <Bell className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="github-activity-eyebrow">
                  <span /> Incident &amp; Error Intelligence · Cross-Tool AI Rescue
                </div>
                <h1>Notification Center</h1>
                <p>
                  Centralized error inbox across CI/CD, Kubernetes, Docker, probes, and logs with AI root cause &amp; rescue steps.
                </p>
              </div>
            </div>

            <div className="github-activity-actions">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  disabled={markAllReadMutation.isPending}
                  title={`Marks all unread alerts in ${markAllScopeLabel} as read, across search, tab filters, and unloaded pages`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-op-border bg-op-surface px-3.5 py-2 text-xs font-semibold text-op-fg hover:bg-op-raised transition-colors disabled:opacity-50"
                >
                  <CheckCheck className="h-3.5 w-3.5 text-op-sage" />
                  <span>Mark all read: {markAllScopeLabel} ({unreadCount})</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleRefresh}
                disabled={manualRefreshing}
                className="github-sync-button px-4 py-2 bg-op-accent hover:bg-op-accent-hover text-op-accent-fg text-xs font-semibold rounded-xl transition-colors flex items-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${showRefreshing ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
          </header>

          <div className="github-activity-content">
            {bannerError && (
              <div
                role="alert"
                className="github-activity-alert p-3.5 git-badge-fail rounded-xl flex items-center justify-between gap-3 text-xs font-medium"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span className="break-words">{bannerError}</span>
                </div>
                <button type="button" onClick={handleRefresh} className="font-semibold underline shrink-0">
                  Retry
                </button>
              </div>
            )}

            <section className="github-history-panel">
              {/* Architectural Tool Filter Underline Bar + Search */}
              <div className="github-history-heading flex-wrap">
                <div className="flex flex-wrap items-center" role="tablist" aria-label="Filter notifications by tool">
                  {toolTabs.map((t) => (
                    <button
                      key={t.key}
                      type="button"
                      role="tab"
                      aria-selected={activeTab === t.key}
                      data-active={activeTab === t.key}
                      onClick={() => setActiveTab(t.key)}
                      className="git-underline-tab"
                    >
                      {t.icon}
                      <span>{t.label}</span>
                      <span className="git-tab-count">{tabCounts[t.key]}</span>
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 pb-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => setUnreadOnly((v) => !v)}
                    aria-pressed={unreadOnly}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      unreadOnly
                        ? 'border-op-sage bg-op-sage-soft text-op-sage'
                        : 'border-op-border bg-op-surface text-op-muted hover:text-op-fg'
                    }`}
                  >
                    <span>Unread ({unreadCount})</span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={groupByIncident}
                    onClick={() => setGroupByIncident((v) => !v)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      groupByIncident
                        ? 'border-op-sage bg-op-sage-soft text-op-sage'
                        : 'border-op-border bg-op-surface text-op-muted hover:text-op-fg'
                    }`}
                  >
                    {groupByIncident ? 'Grouped by incident' : 'Group by incident'}
                  </button>

                  <div className="relative flex-1 sm:flex-initial min-w-0">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-op-muted" />
                    <input
                      type="text"
                      aria-label="Search notifications"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Search alerts, error cause, rescue..."
                      className="w-full sm:w-64 rounded-lg border border-op-border bg-op-surface py-1.5 pl-8 pr-3 text-xs text-op-fg placeholder:text-op-subtle outline-none focus:border-op-border-strong"
                    />
                  </div>
                </div>
              </div>

              {/* Split-Pane Error & AI Rescue Workbench */}
              {feed.isLoading && feed.items.length === 0 ? (
                <div className="github-activity-loading" role="status" aria-live="polite">
                  <span />
                  <span>Loading unified alert feed...</span>
                </div>
              ) : feed.isError && feed.items.length === 0 ? (
                <div className="github-empty-state" role="alert">
                  <div className="github-empty-art" aria-hidden="true">
                    <AlertCircle className="h-6 w-6 text-rose-500" />
                  </div>
                  <span className="github-empty-kicker">
                    {hasAuthError
                      ? authErrorStatus === 401
                        ? 'Authentication required'
                        : 'Access denied'
                      : 'Connection error'}
                  </span>
                  <h3>
                    {hasAuthError
                      ? authErrorStatus === 401
                        ? 'Session expired'
                        : 'Access to this project was revoked'
                      : 'Unable to load notifications'}
                  </h3>
                  <p>{feedErrorMessage || summaryErrorMessage}</p>
                  <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={handleRefresh}
                      className="github-empty-action"
                    >
                      Retry
                    </button>
                  </div>
                </div>
              ) : feed.items.length === 0 ? (
                <div className="github-empty-state">
                  <div className="github-empty-art" aria-hidden="true">
                    <Bell className="h-6 w-6" />
                  </div>
                  <span className="github-empty-kicker">Inbox clear</span>
                  <h3>No alerts match your current view</h3>
                  <p>
                    Errors from GitHub Actions, Kubernetes workloads, Docker containers, Blackbox probes, and deployments route here automatically with AI root-cause and rescue analysis.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
                    {hasFilters ? (
                      <button
                        type="button"
                        onClick={handleResetFilters}
                        className="github-empty-action"
                      >
                        Reset filters
                      </button>
                    ) : (
                      <>
                        <Link to="/projects" className="github-empty-action">
                          View Projects
                        </Link>
                        <Link to="/pipelines" className="github-empty-action">
                          CI/CD Sources
                        </Link>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div className="git-workbench-shell">
                  {/* Left: Paginated Notification Queue */}
                  <div
                    ref={listRef}
                    className="git-workbench-list flex flex-col"
                    role="list"
                    aria-label="Notifications queue"
                  >
                    {(feed.hasGap || feed.gapError) && (
                      <div
                        role="status"
                        className="border-b border-op-border bg-op-raised/60 px-3 py-2 text-[11px] text-op-muted space-y-1.5"
                      >
                        <p className="leading-snug">
                          {feed.gapError
                            ? feed.gapError
                            : 'Many newer alerts arrived; some older alerts between sections are not loaded yet.'}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          {feed.hasGap && (
                            <button
                              type="button"
                              onClick={() => void feed.loadGap()}
                              disabled={feed.isBridging}
                              className="font-semibold text-op-fg underline disabled:opacity-50"
                            >
                              {feed.isBridging ? 'Loading missing alerts...' : 'Load missing alerts'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void feed.resetToLatest()}
                            className="font-semibold text-op-sage underline"
                          >
                            Show latest
                          </button>
                        </div>
                      </div>
                    )}
                    {feed.items.map((n) => {
                      const meta = classifyTool(n);
                      const isSelected = selectedQueueItem?.notificationId === n.notificationId;
                      const hasAi = Boolean(n.aiExplanation || n.aiRemediation);
                      const groupCount = n.groupCount ?? 1;
                      const showUnreadDot = groupByIncident
                        ? Boolean(n.groupHasUnread ?? !n.read)
                        : !n.read;

                      return (
                        <button
                          key={n.notificationId}
                          type="button"
                          onClick={() => {
                            setSelectedQueueId(n.notificationId);
                            setActiveGroupMemberId(null);
                          }}
                          data-selected={isSelected}
                          className="git-workbench-row"
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${meta.badgeClass}`}>
                              {renderToolIcon(meta.iconKey)}
                              <span>{meta.label}</span>
                            </span>
                            <span className="flex items-center gap-1.5 text-[10.5px] text-op-subtle shrink-0">
                              {groupByIncident && groupCount > 1 && (
                                <span>{groupCount} linked</span>
                              )}
                              {showUnreadDot && (
                                <span className="h-1.5 w-1.5 rounded-full bg-rose-500" title="Unread" />
                              )}
                              <span>{new Date(n.createdAt).toLocaleDateString()}</span>
                            </span>
                          </div>

                          <div className={`text-xs leading-snug line-clamp-2 ${n.read ? 'font-medium text-op-muted' : 'font-semibold text-op-fg'}`}>
                            {n.title || n.message}
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[10.5px]">
                            <span className="text-op-subtle truncate">
                              {new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                            {hasAi ? (
                              <span className="inline-flex items-center gap-1 text-op-sage font-medium">
                                <Sparkles className="h-3 w-3" />
                                <span>AI Rescue ready</span>
                              </span>
                            ) : (
                              <span className="text-op-subtle">Analyze available</span>
                            )}
                          </div>
                        </button>
                      );
                    })}

                    <div className="mt-auto border-t border-op-border p-3 space-y-2 bg-op-surface">
                      <div className="text-[11px] text-op-subtle text-center">
                        Showing {feed.items.length} loaded
                        {!unreadOnly && activeTab === 'all' && !debouncedSearch && !groupByIncident && summary
                          ? ` of ${summary.totalCount}`
                          : ''}
                      </div>
                      {feed.loadMoreError && (
                        <div className="text-[11px] text-rose-500 text-center" role="alert">
                          {feed.loadMoreError}
                        </div>
                      )}
                      {feed.hasMore && (
                        <button
                          type="button"
                          onClick={handleLoadMore}
                          disabled={feed.isLoadingMore}
                          aria-busy={feed.isLoadingMore}
                          aria-label="Load more notifications"
                          className="w-full rounded-lg border border-op-border bg-op-raised px-3 py-2 text-xs font-semibold text-op-fg hover:border-op-border-strong transition-colors disabled:opacity-50"
                        >
                          {feed.isLoadingMore ? 'Loading older alerts...' : feed.loadMoreError ? 'Retry loading more' : 'Load more'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Right: Dedicated Error Context & AI Rescue Panel */}
                  {selected && selectedMeta && (
                    <div className="p-5 sm:p-6 space-y-5 min-w-0">
                      {isGroupedSelected && selectedQueueItem && (
                        <div className="space-y-2">
                          <label className="block text-xs font-semibold text-op-fg">
                            Incident #{selectedQueueItem.incidentId} · {selectedQueueItem.groupCount} linked notifications
                            <select
                              className="mt-2 block w-full rounded-lg border border-op-border bg-op-surface p-2 text-xs text-op-fg"
                              value={selected.notificationId}
                              onChange={(e) => setActiveGroupMemberId(Number(e.target.value))}
                            >
                              {activeGroupMembers.map((item) => (
                                <option key={item.notificationId} value={item.notificationId}>
                                  {new Date(item.createdAt).toLocaleString()} · {item.title || item.message}
                                </option>
                              ))}
                            </select>
                          </label>
                          {groupFeed.isLoading && (
                            <p className="text-[11px] text-op-subtle" role="status">
                              Loading linked incident alerts...
                            </p>
                          )}
                          {groupFeed.isError && (
                            <div className="flex items-center justify-between gap-2 text-[11px] text-rose-500" role="alert">
                              <span>{errorMessage(groupFeed.error, 'Could not load incident alerts.')}</span>
                              <button type="button" onClick={() => void groupFeed.refetch()} className="underline font-semibold">
                                Retry
                              </button>
                            </div>
                          )}
                          {groupFeed.hasMore && (
                            <button
                              type="button"
                              onClick={() => void groupFeed.loadMore()}
                              disabled={groupFeed.isLoadingMore}
                              aria-busy={groupFeed.isLoadingMore}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-op-border bg-op-surface px-3 py-1.5 text-[11px] font-semibold text-op-fg hover:bg-op-raised transition-colors disabled:opacity-50"
                            >
                              {groupFeed.isLoadingMore
                                ? 'Loading incident alerts...'
                                : groupFeed.loadMoreError
                                ? 'Retry loading incident alerts'
                                : 'Load more in incident'}
                            </button>
                          )}
                          {groupFeed.loadMoreError && (
                            <p className="text-[11px] text-rose-500" role="alert">
                              {groupFeed.loadMoreError}
                            </p>
                          )}
                        </div>
                      )}

                      {/* Header Strip */}
                      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-op-border pb-4">
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[10.5px] font-semibold uppercase ${selectedMeta.badgeClass}`}>
                              {renderToolIcon(selectedMeta.iconKey)}
                              <span>{selectedMeta.label}</span>
                            </span>
                            <span className="rounded-md border border-op-border bg-op-raised px-2 py-0.5 text-[10px] font-mono text-op-muted">
                              {selected.type}
                            </span>
                            <span className="text-[11px] text-op-subtle">
                              {new Date(selected.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <h2 className="text-base sm:text-lg font-semibold text-op-fg leading-snug break-words">
                            {selected.title || selected.message}
                          </h2>
                          {selected.title && selected.title !== selected.message && (
                            <p className="text-xs text-op-muted leading-relaxed break-words">{selected.message}</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {!selected.read && (
                            <button
                              type="button"
                              onClick={() => handleMarkRead(selected)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-op-border bg-op-surface px-3 py-1.5 text-xs font-medium text-op-fg hover:bg-op-raised transition-colors"
                            >
                              <Check className="h-3.5 w-3.5 text-op-sage" />
                              <span>Mark read</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleAnalyzeNotification(selected.notificationId)}
                            disabled={analyzingId === selected.notificationId}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-op-border bg-op-raised px-3 py-1.5 text-xs font-semibold text-op-fg hover:border-op-border-strong transition-colors disabled:opacity-50"
                          >
                            <RefreshCw className={`h-3.5 w-3.5 text-op-sage ${analyzingId === selected.notificationId ? 'animate-spin' : ''}`} />
                            <span>
                              {analyzingId === selected.notificationId
                                ? 'Analyzing...'
                                : selected.aiExplanation
                                ? 'Refresh AI Rescue'
                                : 'Generate AI Rescue'}
                            </span>
                          </button>
                        </div>
                      </div>

                      {/* AI Diagnosis + Rescue Cards */}
                      {selected.aiExplanation || selected.aiRemediation ? (
                        <div className="space-y-4">
                          {selected.aiExplanation && (
                            <div className="git-ai-callout rounded-r-xl border border-op-border px-4 py-3.5 space-y-1.5">
                              <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-rose-500">
                                <AlertTriangle className="h-3.5 w-3.5" />
                                <span>How the error occurred</span>
                              </div>
                              <p className="text-xs sm:text-[13px] leading-relaxed text-op-fg whitespace-pre-wrap break-words">
                                <RichInlineText text={selected.aiExplanation} />
                              </p>
                            </div>
                          )}

                          {selected.aiRemediation && (
                            <div className="rounded-xl border border-op-border bg-op-raised/60 px-4 py-3.5 space-y-2">
                              <div className="flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-op-sage">
                                <Wrench className="h-3.5 w-3.5" />
                                <span>AI Rescue Plan · How to rectify it</span>
                              </div>
                              <p className="text-xs sm:text-[13px] leading-relaxed text-op-fg whitespace-pre-wrap break-words">
                                <RichInlineText text={selected.aiRemediation} />
                              </p>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="rounded-xl border border-dashed border-op-border bg-op-raised/30 p-6 text-center space-y-3">
                          <Sparkles className="h-6 w-6 text-op-sage mx-auto" />
                          <div className="space-y-1">
                            <h3 className="text-sm font-semibold text-op-fg">AI analysis not yet mapped for this alert</h3>
                            <p className="text-xs text-op-muted max-w-md mx-auto">
                              Run the Sovereign AI Engine on this event to extract the root cause and step-by-step rescue commands.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleAnalyzeNotification(selected.notificationId)}
                            disabled={analyzingId === selected.notificationId}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-op-accent px-4 py-2 text-xs font-semibold text-op-accent-fg hover:bg-op-accent-hover transition-colors disabled:opacity-50"
                          >
                            <Sparkles className="h-3.5 w-3.5" />
                            <span>
                              {analyzingId === selected.notificationId ? 'Analyzing...' : 'Analyze & Generate AI Rescue'}
                            </span>
                          </button>
                        </div>
                      )}

                      {(() => {
                        const incidentPath = getIncidentInvestigationPath(selected);
                        const remediationPath = getGuidedRemediationPath(selected);
                        if (!incidentPath || !remediationPath) return null;
                        return (
                          <div className="flex flex-wrap items-center gap-3">
                            <Link className="text-sm font-semibold underline" to={incidentPath}>
                              Investigate incident #{selected.incidentId} →
                            </Link>
                            <Link
                              className="inline-flex items-center gap-1.5 rounded-lg border border-op-border bg-op-raised px-3 py-1.5 text-xs font-semibold text-op-fg hover:border-op-border-strong transition-colors"
                              to={remediationPath}
                            >
                              <Wrench className="h-3.5 w-3.5 text-op-sage" />
                              <span>Open Guided Remediation →</span>
                            </Link>
                          </div>
                        );
                      })()}
                      {selected.projectId && (
                        <Link className="text-sm underline" to={'/operations?project=' + selected.projectId}>
                          View project timeline →
                        </Link>
                      )}
                      {/* Bottom Action Strip: Deep Link + Copilot */}
                      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-op-border pt-4">
                        <Link
                          to={selectedMeta.deepLinkPath}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-op-border bg-op-surface px-3 py-1.5 text-xs font-semibold text-op-fg hover:bg-op-raised transition-colors"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-op-sage" />
                          <span>{selectedMeta.deepLinkLabel}</span>
                        </Link>

                        <button
                          type="button"
                          onClick={() => {
                            openAiCopilot(
                              `Help me resolve [${selectedMeta.label}] alert: "${selected.title || selected.message}". ${
                                selected.aiExplanation ? `Root cause observed: ${selected.aiExplanation}. ` : ''
                              }Give me exact verification and rescue commands.`,
                            );
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-op-accent px-3.5 py-1.5 text-xs font-semibold text-op-accent-fg hover:bg-op-accent-hover transition-colors"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>Fix with AI Copilot</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </SidebarLayout>
  );
};
