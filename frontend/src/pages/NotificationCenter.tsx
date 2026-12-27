import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { SidebarLayout } from '../components/SidebarLayout';
import { api, type NotificationItem } from '../services/api';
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

type ToolTab = 'all' | 'cicd' | 'kubernetes' | 'docker' | 'blackbox' | 'logs' | 'deployments' | 'metrics';

interface ToolMeta {
  tab: Exclude<ToolTab, 'all'>;
  label: string;
  badgeClass: string;
  deepLinkPath: string;
  deepLinkLabel: string;
  icon: React.ReactNode;
}

function classifyTool(n: NotificationItem): ToolMeta {
  const raw = `${n.sourceType ?? ''} ${n.type ?? ''} ${n.title ?? ''} ${n.message ?? ''}`.toUpperCase();
  const source = n.sourceType?.trim().toUpperCase() ?? '';
  const type = n.type?.trim().toUpperCase() ?? '';

  const cicdMeta = (): ToolMeta => {
    const isExternalNonGithub =
      source === 'GITLAB' ||
      source === 'GITLAB_CI' ||
      source === 'JENKINS' ||
      (source !== 'GITHUB_ACTIONS' &&
        source !== 'GITHUB' &&
        source !== 'PULL_REQUEST' &&
        (raw.includes('GITLAB') || raw.includes('JENKINS')));
    if (isExternalNonGithub) {
      return {
        tab: 'cicd',
        label: n.sourceType?.replace(/_/g, ' ') || (raw.includes('GITLAB') ? 'GitLab CI' : 'Jenkins'),
        badgeClass: 'git-badge-fail',
        deepLinkPath: n.pipelineRunId ? `/pipelines/${n.pipelineRunId}` : '/pipelines',
        deepLinkLabel: n.pipelineRunId ? 'Inspect Pipeline Run →' : 'Open Pipelines →',
        icon: <GitBranch className="h-3.5 w-3.5" />,
      };
    }
    return {
      tab: 'cicd',
      label: n.sourceType?.replace(/_/g, ' ') || 'CI/CD',
      badgeClass: 'git-badge-fail',
      deepLinkPath: n.pipelineRunId ? `/github?tab=actions&runId=${n.pipelineRunId}` : '/github',
      deepLinkLabel: n.pipelineRunId ? 'Inspect Workflow Logs →' : 'Open GitHub Activity →',
      icon: <GitBranch className="h-3.5 w-3.5" />,
    };
  };
  const kubernetesMeta = (): ToolMeta => ({
    tab: 'kubernetes',
    label: 'Kubernetes',
    badgeClass: 'git-badge-fail',
    deepLinkPath: '/kubernetes',
    deepLinkLabel: 'Open Kubernetes Workloads →',
    icon: <Server className="h-3.5 w-3.5" />,
  });
  const dockerMeta = (): ToolMeta => ({
    tab: 'docker',
    label: 'Docker',
    badgeClass: 'git-badge-warn',
    deepLinkPath: '/docker',
    deepLinkLabel: 'Open Docker Containers →',
    icon: <Box className="h-3.5 w-3.5" />,
  });
  const blackboxMeta = (): ToolMeta => ({
    tab: 'blackbox',
    label: 'Blackbox Probe',
    badgeClass: 'git-badge-warn',
    deepLinkPath: '/blackbox',
    deepLinkLabel: 'Open Blackbox Probes →',
    icon: <Globe className="h-3.5 w-3.5" />,
  });
  const deploymentMeta = (): ToolMeta => {
    const isFailed = raw.includes('FAIL') || raw.includes('ERROR');
    return {
      tab: 'deployments',
      label: 'Deployment',
      badgeClass: isFailed ? 'git-badge-fail' : 'git-badge-pass',
      deepLinkPath: '/deployments',
      deepLinkLabel: 'Open Deployments →',
      icon: <Rocket className="h-3.5 w-3.5" />,
    };
  };
  const metricsMeta = (label = 'Prometheus'): ToolMeta => ({
    tab: 'metrics',
    label,
    badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
    deepLinkPath: n.projectId ? '/operations?project=' + n.projectId : '/operations',
    deepLinkLabel: 'Inspect metric context →',
    icon: <Activity className="h-4 w-4" />,
  });
  const logsMeta = (isIncident: boolean): ToolMeta => ({
    tab: 'logs',
    label: n.sourceType?.replace(/_/g, ' ') || 'Logs & Alerts',
    badgeClass: raw.includes('RESOLVED') || raw.includes('SUCCESS') ? 'git-badge-pass' : 'git-badge-warn',
    deepLinkPath: isIncident ? '/incidents' : '/logs',
    deepLinkLabel: isIncident ? 'Open Incident Management →' : 'Open System Logs →',
    icon: <FileText className="h-3.5 w-3.5" />,
  });

  // Recognized sourceType decides both tab and destination regardless of message wording.
  switch (source) {
    case 'PROMETHEUS':
      return metricsMeta('Prometheus');
    case 'ANOMALY':
      return metricsMeta('Metric Anomaly');
    case 'SLO':
      return metricsMeta('SLO');
    case 'CAPACITY_COST':
      return metricsMeta('Capacity & Cost');
    case 'GITHUB_ACTIONS':
    case 'GITHUB':
    case 'GITLAB':
    case 'GITLAB_CI':
    case 'JENKINS':
    case 'PULL_REQUEST':
      return cicdMeta();
    case 'KUBERNETES':
      return kubernetesMeta();
    case 'DOCKER':
      return dockerMeta();
    case 'BLACKBOX':
      return blackboxMeta();
    case 'DEPLOYMENT':
      return deploymentMeta();
    case 'SYSTEM_LOGS':
      return logsMeta(false);
    case 'INCIDENT':
      return logsMeta(true);
    default:
      break;
  }

  // Legacy inference when sourceType is missing or unknown.
  if (type === 'METRIC_ANOMALY') {
    return metricsMeta('Prometheus');
  }
  if (
    raw.includes('GITHUB') ||
    raw.includes('PIPELINE') ||
    raw.includes('JENKINS') ||
    raw.includes('GITLAB') ||
    raw.includes('PULL_REQUEST') ||
    n.pipelineRunId != null
  ) {
    return cicdMeta();
  }
  if (raw.includes('KUBE') || raw.includes('POD') || raw.includes('CRASHLOOP') || raw.includes('K8S')) {
    return kubernetesMeta();
  }
  if (raw.includes('DOCKER') || raw.includes('CONTAINER')) {
    return dockerMeta();
  }
  if (raw.includes('BLACKBOX') || raw.includes('PROBE') || raw.includes('TLS') || raw.includes('HTTP 5')) {
    return blackboxMeta();
  }
  if (raw.includes('DEPLOY')) {
    return deploymentMeta();
  }
  return logsMeta(raw.includes('INCIDENT'));
}

export const NotificationCenter: React.FC = () => {
  const { currentProjectId } = useProject();

  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [activeTab, setActiveTab] = useState<ToolTab>('all');
  const [groupByIncident, setGroupByIncident] = useState(true);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [analyzingId, setAnalyzingId] = useState<number | null>(null);
  const hasLoadedRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const analyzedTimestampsRef = useRef<Map<number, number>>(new Map());

  const fetchNotifications = useCallback(async (isManual = false) => {
    const seq = ++fetchSeqRef.current;
    const startedAt = Date.now();
    if (isManual) setRefreshing(true);
    try {
      const data = await api.getNotifications();
      if (seq !== fetchSeqRef.current) return;
      hasLoadedRef.current = true;
      setNotifications((prev) => {
        const prevById = new Map(prev.map((n) => [n.notificationId, n]));
        return data.map((item) => {
          const analyzedAt = analyzedTimestampsRef.current.get(item.notificationId);
          if (analyzedAt && analyzedAt >= startedAt) {
            return prevById.get(item.notificationId) ?? item;
          }
          return item;
        });
      });
      setError('');
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      if (isManual || !hasLoadedRef.current) {
        setError(errorMessage(err, 'Could not fetch notifications. Check connection.'));
      }
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        fetchNotifications(false);
      }
    }, 15000);
    return () => clearInterval(interval);
  }, [fetchNotifications]);

  const handleMarkRead = async (id: number) => {
    try {
      await api.markNotificationRead(id);
      setNotifications((prev) =>
        prev.map((n) => (n.notificationId === id ? { ...n, read: true } : n)),
      );
    } catch (err) {
      setError(errorMessage(err, 'Failed to update notification'));
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    } catch (err) {
      setError(errorMessage(err, 'Failed to mark all as read'));
    }
  };

  const handleAnalyzeNotification = async (id: number) => {
    setAnalyzingId(id);
    try {
      const updated = await api.analyzeNotification(id);
      analyzedTimestampsRef.current.set(id, Date.now());
      setNotifications((prev) =>
        prev.map((n) => (n.notificationId === id ? updated : n)),
      );
      setError('');
    } catch (err) {
      setError(errorMessage(err, 'AI analysis unavailable for this alert right now.'));
    } finally {
      setAnalyzingId(null);
    }
  };

  const scopedNotifications = useMemo(() => {
    if (currentProjectId == null) return notifications;
    return notifications.filter((n) => n.projectId == null || n.projectId === currentProjectId);
  }, [notifications, currentProjectId]);

  const tabCounts = useMemo(() => {
    const counts: Record<ToolTab, number> = {
      all: scopedNotifications.length,
      cicd: 0,
      kubernetes: 0,
      docker: 0,
      blackbox: 0,
      logs: 0,
      deployments: 0,
      metrics: 0,
    };
    scopedNotifications.forEach((n) => {
      counts[classifyTool(n).tab] += 1;
    });
    return counts;
  }, [scopedNotifications]);

  const filteredNotifications = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedNotifications.filter((n) => {
      if (unreadOnly && n.read) return false;
      if (activeTab !== 'all' && classifyTool(n).tab !== activeTab) return false;
      if (!q) return true;
      return `${n.title ?? ''} ${n.message ?? ''} ${n.sourceType ?? ''} ${n.aiExplanation ?? ''} ${n.aiRemediation ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [scopedNotifications, unreadOnly, activeTab, searchQuery]);

  useEffect(() => {
    if (filteredNotifications.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !filteredNotifications.some((n) => n.notificationId === selectedId)) {
      setSelectedId(filteredNotifications[0].notificationId);
    }
  }, [filteredNotifications, selectedId]);

  const selected = useMemo(
    () => filteredNotifications.find((n) => n.notificationId === selectedId) ?? null,
    [filteredNotifications, selectedId],
  );

  // Only combine records when the server explicitly linked them to the same project incident.
  const groups = useMemo(() => {
    const result = new Map<string, NotificationItem[]>();
    for (const n of filteredNotifications) {
      const key = groupByIncident && n.projectId && n.incidentId
        ? `incident-${n.projectId}-${n.incidentId}` : `notice-${n.notificationId}`;
      const group = result.get(key);
      if (group) group.push(n);
      else result.set(key, [n]);
    }
    return [...result.values()];
  }, [filteredNotifications, groupByIncident]);
  const selectedGroup = groups.find(group => group.some(n => n.notificationId === selectedId));

  const unreadCount = scopedNotifications.filter((n) => !n.read).length;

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

  const selectedMeta = selected ? classifyTool(selected) : null;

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
                  className="inline-flex items-center gap-1.5 rounded-xl border border-op-border bg-op-surface px-3.5 py-2 text-xs font-semibold text-op-fg hover:bg-op-raised transition-colors"
                >
                  <CheckCheck className="h-3.5 w-3.5 text-op-sage" />
                  <span>Mark all read ({unreadCount})</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => fetchNotifications(true)}
                disabled={refreshing}
                className="github-sync-button px-4 py-2 bg-op-accent hover:bg-op-accent-hover text-op-accent-fg text-xs font-semibold rounded-xl transition-colors flex items-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>
          </header>

          <div className="github-activity-content">
            {error && (
              <div className="github-activity-alert p-3.5 git-badge-fail rounded-xl flex items-center justify-between gap-3 text-xs font-medium">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
                <button type="button" onClick={() => fetchNotifications(true)} className="font-semibold underline">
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

                <div className="flex flex-wrap items-center gap-2 pb-2">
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

                  <button type="button" aria-pressed={groupByIncident} onClick={() => setGroupByIncident(v => !v)}
                    className="rounded-lg border border-op-border px-3 py-1.5 text-xs font-medium">
                    {groupByIncident ? 'Grouped by incident' : 'Group by incident'}
                  </button>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-op-muted" />
                    <input
                      type="text"
                      aria-label="Search notifications"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search alerts, error cause, rescue..."
                      className="w-56 sm:w-64 rounded-lg border border-op-border bg-op-surface py-1.5 pl-8 pr-3 text-xs text-op-fg placeholder:text-op-subtle outline-none focus:border-op-border-strong"
                    />
                  </div>
                </div>
              </div>

              {/* Split-Pane Error & AI Rescue Workbench */}
              {loading && notifications.length === 0 ? (
                <div className="github-activity-loading">
                  <span />
                  <span>Loading unified alert feed...</span>
                </div>
              ) : filteredNotifications.length === 0 ? (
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
                    {(unreadOnly || activeTab !== 'all' || searchQuery) ? (
                      <button
                        type="button"
                        onClick={() => {
                          setUnreadOnly(false);
                          setActiveTab('all');
                          setSearchQuery('');
                        }}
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
                  {/* Left: Notification Queue */}
                  <div className="git-workbench-list" role="list" aria-label="Notifications queue">
                    {groups.map(group => {
                      const n = group[0];
                      const meta = classifyTool(n);
                      const isSelected = group === selectedGroup;
                      const hasAi = Boolean(n.aiExplanation || n.aiRemediation);

                      return (
                        <button
                          key={n.notificationId}
                          type="button"
                          onClick={() => setSelectedId(n.notificationId)}
                          data-selected={isSelected}
                          className="git-workbench-row"
                        >
                          <div className="flex w-full items-center justify-between gap-2">
                            <span className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${meta.badgeClass}`}>
                              {meta.icon}
                              <span>{meta.label}</span>
                            </span>
                            <span className="flex items-center gap-1.5 text-[10.5px] text-op-subtle shrink-0">
                              {group.length > 1 && <span>{group.length} linked</span>}
                              {group.some(item => !item.read) && (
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
                  </div>

                  {/* Right: Dedicated Error Context & AI Rescue Panel */}
                  {selected && selectedMeta && (
                    <div className="p-5 sm:p-6 space-y-5 min-w-0">
                      {selectedGroup && selectedGroup.length > 1 && (
                        <label className="block text-xs font-semibold">Incident #{selected.incidentId} · {selectedGroup.length} linked notifications
                          <select className="mt-2 block w-full rounded-lg border border-op-border bg-op-surface p-2"
                            value={selected.notificationId} onChange={e => setSelectedId(Number(e.target.value))}>
                            {selectedGroup.map(item => <option key={item.notificationId} value={item.notificationId}>
                              {new Date(item.createdAt).toLocaleString()} · {item.title || item.message}
                            </option>)}
                          </select>
                        </label>
                      )}
                      {/* Header Strip */}
                      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-op-border pb-4">
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[10.5px] font-semibold uppercase ${selectedMeta.badgeClass}`}>
                              {selectedMeta.icon}
                              <span>{selectedMeta.label}</span>
                            </span>
                            <span className="rounded-md border border-op-border bg-op-raised px-2 py-0.5 text-[10px] font-mono text-op-muted">
                              {selected.type}
                            </span>
                            <span className="text-[11px] text-op-subtle">
                              {new Date(selected.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <h2 className="text-base sm:text-lg font-semibold text-op-fg leading-snug">
                            {selected.title || selected.message}
                          </h2>
                          {selected.title && selected.title !== selected.message && (
                            <p className="text-xs text-op-muted leading-relaxed">{selected.message}</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {!selected.read && (
                            <button
                              type="button"
                              onClick={() => handleMarkRead(selected.notificationId)}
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
                              <p className="text-xs sm:text-[13px] leading-relaxed text-op-fg whitespace-pre-wrap">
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
                              <p className="text-xs sm:text-[13px] leading-relaxed text-op-fg whitespace-pre-wrap">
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

                      {selected.incidentId && selected.projectId && (
                        <div className="flex flex-wrap items-center gap-3">
                          <Link className="text-sm font-semibold underline" to={`/incidents?incident=${selected.incidentId}&project=${selected.projectId}`}>
                            Investigate incident #{selected.incidentId} →
                          </Link>
                          <Link
                            className="inline-flex items-center gap-1.5 rounded-lg border border-op-border bg-op-raised px-3 py-1.5 text-xs font-semibold text-op-fg hover:border-op-border-strong transition-colors"
                            to={`/incidents?incident=${selected.incidentId}&project=${selected.projectId}&section=remediation`}
                          >
                            <Wrench className="h-3.5 w-3.5 text-op-sage" />
                            <span>Open Guided Remediation →</span>
                          </Link>
                        </div>
                      )}
                      {selected.projectId && <Link className="text-sm underline" to={'/operations?project=' + selected.projectId}>View project timeline →</Link>}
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
