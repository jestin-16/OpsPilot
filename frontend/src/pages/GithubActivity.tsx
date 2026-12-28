import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useProject } from '../context/ProjectContext';
import { SidebarLayout } from '../components/SidebarLayout';
import { useQueryClient } from '@tanstack/react-query';
import {
  api,
  type CommitLog,
  type Deployment,
  type PipelineRun,
  type Project,
  type PullRequestLog,
} from '../services/api';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Filter,
  GitBranch,
  GitCommit,
  GitMerge,
  GitPullRequest,
  PlayCircle,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  Sparkles,
  User,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { errorMessage } from '../services/projectApi';
import { isSuccessfulDeployment } from '../lib/deployments';
import { PipelineLogInspector, RichInlineText } from '../components/git/PipelineLogInspector';
import {
  notificationKeys,
  useNotificationSummary,
  useOptionalNotificationUserId,
} from '../hooks/useNotifications';

type GitTab = 'actions' | 'commits' | 'pulls';
type TimeWindow = 'ALL' | '24H' | '7D' | '30D';
type StatusFilter = 'ALL' | 'FAILED' | 'SUCCESS' | 'IN_PROGRESS' | 'OPEN' | 'MERGED' | 'CLOSED' | 'WITH_CI' | 'DEPLOYED';

const TIME_CUTOFF_MS: Record<Exclude<TimeWindow, 'ALL'>, number> = {
  '24H': 24 * 60 * 60 * 1000,
  '7D': 7 * 24 * 60 * 60 * 1000,
  '30D': 30 * 24 * 60 * 60 * 1000,
};

function withinTimeWindow(iso: string | undefined, window: TimeWindow): boolean {
  if (window === 'ALL' || !iso) return true;
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return true;
  return Date.now() - ts <= TIME_CUTOFF_MS[window];
}

export const GithubActivity: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as GitTab) || 'actions';
  const initialRunId = searchParams.get('runId') ? Number(searchParams.get('runId')) : null;

  const [activeTab, setActiveTab] = useState<GitTab>(
    initialTab === 'commits' || initialTab === 'pulls' ? initialTab : 'actions'
  );
  const [commits, setCommits] = useState<CommitLog[]>([]);
  const [pulls, setPulls] = useState<PullRequestLog[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [pipelines, setPipelines] = useState<PipelineRun[]>([]);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const queryClient = useQueryClient();
  const userId = useOptionalNotificationUserId();

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [analyzingRunId, setAnalyzingRunId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Filter state
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [branchFilter, setBranchFilter] = useState('ALL');
  const [authorFilter, setAuthorFilter] = useState('ALL');
  const [timeWindow, setTimeWindow] = useState<TimeWindow>('ALL');
  const [aiOnly, setAiOnly] = useState(false);

  const { currentProjectId, selectProject } = useProject();
  const [projectId, setProjectId] = useState<number>(currentProjectId ?? -1);
  const [selectedCommit, setSelectedCommit] = useState<CommitLog | null>(null);
  const [selectedPull, setSelectedPull] = useState<PullRequestLog | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<number | null>(initialRunId);

  const loadSeqRef = useRef(0);
  const scopeProjectId = projectId === -1 ? null : projectId;
  const summaryQuery = useNotificationSummary(scopeProjectId, {
    refetchInterval: false,
  });
  const unreadAiCount = summaryQuery.isError ? 0 : (summaryQuery.data?.unreadAiCount ?? 0);

  useEffect(() => {
    setProjectId(currentProjectId ?? -1);
  }, [currentProjectId]);

  const loadData = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError('');
    try {
      const scope = projectId === -1 ? 'ALL' : projectId;
      const [commitsData, pullsData, projectsData, pipelinesData, deploymentsData] = await Promise.all([
        api.getCommits(scope),
        api.getPullRequests(scope).catch(() => []),
        api.getProjects().catch(() => []),
        api.getPipelineRuns().catch(() => []),
        api.getAllDeployments().catch(() => []),
      ]);
      if (seq !== loadSeqRef.current) return;
      setCommits(commitsData);
      setPulls(pullsData);
      setProjects((prev) => (prev.length === 0 ? projectsData : prev));
      setPipelines(pipelinesData);
      setDeployments(deploymentsData);
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setError(errorMessage(err, 'Failed to load GitHub activity'));
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [projectId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const getPipelineForCommit = useCallback(
    (sha?: string, projId?: number) => {
      if (!sha) return undefined;
      return pipelines.find(
        (p) =>
          (p.commitSha === sha || p.commitSha?.startsWith(sha.slice(0, 7))) &&
          (!projId || p.project?.id === projId)
      );
    },
    [pipelines]
  );

  const getDeploymentForCommit = useCallback(
    (sha: string, projId?: number) => {
      const pipeline = getPipelineForCommit(sha, projId);
      if (!pipeline) return null;
      return deployments.find(
        (d) =>
          d.projectId === (projId || pipeline.project?.id) &&
          d.version === sha.substring(0, 7)
      );
    },
    [deployments, getPipelineForCommit]
  );

  // Dynamic filter dropdown options derived from live repository activity
  const availableBranches = useMemo(() => {
    const set = new Set<string>();
    pipelines.forEach((r) => {
      if ((projectId === -1 || r.project?.id === projectId) && r.branch) set.add(r.branch);
    });
    commits.forEach((c) => {
      if (c.branchName) set.add(c.branchName);
    });
    pulls.forEach((pr) => {
      if (pr.sourceBranch) set.add(pr.sourceBranch);
      if (pr.targetBranch) set.add(pr.targetBranch);
    });
    return Array.from(set).sort();
  }, [pipelines, commits, pulls, projectId]);

  const availableAuthors = useMemo(() => {
    const set = new Set<string>();
    pipelines.forEach((r) => {
      if ((projectId === -1 || r.project?.id === projectId) && r.author) set.add(r.author);
    });
    commits.forEach((c) => {
      if (c.author) set.add(c.author);
    });
    pulls.forEach((pr) => {
      if (pr.author) set.add(pr.author);
    });
    return Array.from(set).sort();
  }, [pipelines, commits, pulls, projectId]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (statusFilter !== 'ALL') count++;
    if (branchFilter !== 'ALL') count++;
    if (authorFilter !== 'ALL') count++;
    if (timeWindow !== 'ALL') count++;
    if (aiOnly) count++;
    if (search.trim()) count++;
    return count;
  }, [statusFilter, branchFilter, authorFilter, timeWindow, aiOnly, search]);

  const clearAllFilters = () => {
    setSearch('');
    setStatusFilter('ALL');
    setBranchFilter('ALL');
    setAuthorFilter('ALL');
    setTimeWindow('ALL');
    setAiOnly(false);
  };

  const scopedRuns = useMemo(() => {
    return pipelines.filter((r) => {
      if (projectId !== -1 && r.project?.id !== projectId) return false;
      if (branchFilter !== 'ALL' && r.branch !== branchFilter) return false;
      if (authorFilter !== 'ALL' && r.author !== authorFilter) return false;
      if (!withinTimeWindow(r.createdAt, timeWindow)) return false;
      if (aiOnly && !r.aiRootCause) return false;
      if (statusFilter === 'FAILED' && r.status.toUpperCase() !== 'FAILED') return false;
      if (statusFilter === 'SUCCESS' && r.status.toUpperCase() !== 'SUCCESS') return false;
      if (statusFilter === 'IN_PROGRESS' && r.status.toUpperCase() !== 'IN_PROGRESS') return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = [
          r.workflowName,
          r.commitMessage,
          r.commitSha,
          r.branch,
          r.author,
          r.project?.projectName,
          r.aiErrorCategory,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [pipelines, projectId, branchFilter, authorFilter, timeWindow, aiOnly, statusFilter, search]);

  const filteredCommits = useMemo(() => {
    return commits.filter((c) => {
      if (branchFilter !== 'ALL' && c.branchName !== branchFilter) return false;
      if (authorFilter !== 'ALL' && c.author !== authorFilter) return false;
      if (!withinTimeWindow(c.timestamp, timeWindow)) return false;

      const linkedRun = getPipelineForCommit(c.commitSha, c.projectId);
      const linkedDeploy = getDeploymentForCommit(c.commitSha, c.projectId);

      if (aiOnly && !linkedRun?.aiRootCause) return false;
      if (statusFilter === 'WITH_CI' && !linkedRun) return false;
      if (statusFilter === 'FAILED' && linkedRun?.status.toUpperCase() !== 'FAILED') return false;
      if (statusFilter === 'SUCCESS' && linkedRun?.status.toUpperCase() !== 'SUCCESS') return false;
      if (statusFilter === 'DEPLOYED' && !linkedDeploy) return false;

      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = [c.message, c.commitSha, c.author, c.branchName, c.projectName]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [commits, branchFilter, authorFilter, timeWindow, aiOnly, statusFilter, search, getPipelineForCommit, getDeploymentForCommit]);

  const filteredPulls = useMemo(() => {
    return pulls.filter((pr) => {
      if (branchFilter !== 'ALL' && pr.sourceBranch !== branchFilter && pr.targetBranch !== branchFilter) {
        return false;
      }
      if (authorFilter !== 'ALL' && pr.author !== authorFilter) return false;
      if (!withinTimeWindow(pr.updatedAt, timeWindow)) return false;

      const linkedRun = getPipelineForCommit(pr.headSha, pr.projectId);
      if (aiOnly && !linkedRun?.aiRootCause) return false;

      if (statusFilter === 'FAILED' && (pr.checksStatus || '').toUpperCase() !== 'FAILED') return false;
      if (statusFilter === 'SUCCESS' && (pr.checksStatus || '').toUpperCase() !== 'SUCCESS') return false;
      if (statusFilter === 'OPEN' && pr.state.toUpperCase() !== 'OPEN') return false;
      if (statusFilter === 'MERGED' && pr.state.toUpperCase() !== 'MERGED') return false;
      if (statusFilter === 'CLOSED' && pr.state.toUpperCase() !== 'CLOSED') return false;

      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const hay = [pr.title, String(pr.prNumber), pr.author, pr.sourceBranch, pr.targetBranch, pr.projectName]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [pulls, branchFilter, authorFilter, timeWindow, aiOnly, statusFilter, search, getPipelineForCommit]);

  const selectedRun = useMemo(() => {
    if (scopedRuns.length === 0) return null;
    if (selectedRunId != null) {
      const found = scopedRuns.find((r) => r.runId === selectedRunId);
      if (found) return found;
    }
    return scopedRuns[0];
  }, [scopedRuns, selectedRunId]);

  const handleSync = async () => {
    setSyncing(true);
    setWarning('');
    setSuccessMsg('');
    setError('');
    try {
      const res = await api.syncAllGitHub(projectId === -1 ? 'ALL' : projectId);
      const summary = `Synced ${res.synced_commits ?? res.synced_count ?? 0} commits, ${res.synced_pulls ?? 0} pull requests, ${res.synced_runs ?? 0} workflow runs${
        res.analyzed_failures ? ` (${res.analyzed_failures} failure(s) mapped to AI)` : ''
      }.`;
      if (res.warning) {
        setWarning(`${summary} Warning: ${res.warning}`);
      } else {
        setSuccessMsg(summary);
      }
      await loadData();
      void queryClient.invalidateQueries({ queryKey: notificationKeys.summaries(userId) });
    } catch (err) {
      setError(errorMessage(err, 'Failed to sync GitHub activity'));
    } finally {
      setSyncing(false);
      setTimeout(() => {
        setWarning('');
        setSuccessMsg('');
      }, 9000);
    }
  };

  const handleAnalyzeRun = async (runId: number) => {
    setAnalyzingRunId(runId);
    setError('');
    try {
      const updated = await api.analyzePipelineRun(runId);
      setPipelines((prev) => prev.map((r) => (r.runId === runId ? updated : r)));
      setSuccessMsg(`AI diagnosis completed for Run #${runId} and notification sent.`);
      await loadData();
      void queryClient.invalidateQueries({ queryKey: notificationKeys.summaries(userId) });
    } catch (err) {
      setError(errorMessage(err, `Failed to analyze run #${runId}`));
    } finally {
      setAnalyzingRunId(null);
    }
  };

  const totalScopedRuns = pipelines.filter((r) => projectId === -1 || r.project?.id === projectId);
  const failedRunsCount = totalScopedRuns.filter((r) => r.status.toUpperCase() === 'FAILED').length;
  const aiDiagnosedCount = totalScopedRuns.filter((r) => Boolean(r.aiRootCause)).length;

  const switchTab = (tab: GitTab) => {
    setActiveTab(tab);
    setStatusFilter('ALL');
    setSelectedCommit(null);
    setSelectedPull(null);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', tab);
      return next;
    });
  };

  const tabStatusChips: { key: StatusFilter; label: string }[] =
    activeTab === 'actions'
      ? [
          { key: 'ALL', label: 'All' },
          { key: 'FAILED', label: 'Failed' },
          { key: 'SUCCESS', label: 'Passed' },
          { key: 'IN_PROGRESS', label: 'In Progress' },
        ]
      : activeTab === 'pulls'
      ? [
          { key: 'ALL', label: 'All' },
          { key: 'OPEN', label: 'Open' },
          { key: 'MERGED', label: 'Merged' },
          { key: 'CLOSED', label: 'Closed' },
          { key: 'FAILED', label: 'Checks Failed' },
        ]
      : [
          { key: 'ALL', label: 'All' },
          { key: 'WITH_CI', label: 'Has CI Run' },
          { key: 'FAILED', label: 'CI Failed' },
          { key: 'DEPLOYED', label: 'Deployed' },
        ];

  return (
    <SidebarLayout>
      <div className="github-activity-page dashboard-page">
        <div className={`github-activity-main ${selectedCommit || selectedPull ? 'has-selected-commit' : ''}`}>
          {/* Clean Flat Editorial Header (aligned 1:1 with topbar) */}
          <header className="github-activity-header flex-wrap">
            <div className="github-activity-heading">
              <div className="github-activity-mark">
                <GitBranch className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="github-activity-eyebrow">
                  <span /> Source control · GitHub Actions, Commits &amp; Pull Logs
                </div>
                <h1>GitHub Activity &amp; CI Intelligence</h1>
                <p>
                  Workflow execution logs, commit stream, pull requests, and automatic AI failure diagnosis.
                </p>
              </div>
            </div>

            <div className="github-activity-actions">
              <label className="github-project-filter">
                <span>Project scope</span>
                <select
                  value={projectId}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    setProjectId(next);
                    selectProject(next === -1 ? null : next);
                  }}
                  className="bg-op-raised border border-op-border text-op-fg text-sm rounded-xl pl-3.5 pr-8 py-2 outline-none focus:border-op-border-strong"
                >
                  <option value={-1}>All Projects</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.projectName}
                    </option>
                  ))}
                </select>
              </label>

              {unreadAiCount > 0 && (
                <Link
                  to="/notifications"
                  className="git-badge-fail inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold hover:opacity-90 transition-opacity"
                  title="Inspect mapped CI/CD errors and AI rescue plans in Notification Center"
                >
                  <Bell className="h-3.5 w-3.5" />
                  <span>
                    {unreadAiCount} AI {unreadAiCount === 1 ? 'Alert' : 'Alerts'} →
                  </span>
                </Link>
              )}

              <button
                onClick={handleSync}
                disabled={syncing}
                className="github-sync-button px-4 py-2.5 bg-op-accent hover:bg-op-accent-hover text-op-accent-fg text-sm font-semibold rounded-xl transition-colors flex items-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
                {syncing ? 'Syncing GitHub...' : 'Sync GitHub Activity'}
              </button>
            </div>
          </header>

          <div className="github-activity-content">
            {/* Alerts */}
            {error && (
              <div className="github-activity-alert p-3.5 git-badge-fail rounded-xl flex items-center gap-3 text-sm">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {warning && (
              <div className="github-activity-alert p-3.5 git-badge-warn rounded-xl flex items-center gap-3 text-sm">
                <AlertCircle className="w-5 h-5 shrink-0" />
                <span>{warning}</span>
              </div>
            )}
            {successMsg && (
              <div className="github-activity-alert p-3.5 git-badge-pass rounded-xl flex items-center gap-3 text-sm">
                <CheckCircle className="w-5 h-5 shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            {/* Full-Width Un-carded Workspace */}
            <section className="github-history-panel">
              {/* Single Architectural Underline Tab Bar + Full-Width Search + Filter Button */}
              <div className="github-history-heading flex-wrap">
                <div className="flex flex-wrap items-center">
                  <button
                    type="button"
                    data-active={activeTab === 'actions'}
                    onClick={() => switchTab('actions')}
                    className="git-underline-tab"
                  >
                    <PlayCircle className="h-3.5 w-3.5" />
                    <span>GitHub Actions Logs</span>
                    <span className="git-tab-count">{scopedRuns.length}</span>
                    {failedRunsCount > 0 && (
                      <span className="git-badge-fail rounded-full px-1.5 py-0.2 text-[10px] font-bold">
                        {failedRunsCount} failed
                      </span>
                    )}
                  </button>

                  <button
                    type="button"
                    data-active={activeTab === 'commits'}
                    onClick={() => switchTab('commits')}
                    className="git-underline-tab"
                  >
                    <GitCommit className="h-3.5 w-3.5" />
                    <span>Commit Logs</span>
                    <span className="git-tab-count">{filteredCommits.length}</span>
                  </button>

                  <button
                    type="button"
                    data-active={activeTab === 'pulls'}
                    onClick={() => switchTab('pulls')}
                    className="git-underline-tab"
                  >
                    <GitPullRequest className="h-3.5 w-3.5" />
                    <span>Pull Request Logs</span>
                    <span className="git-tab-count">{filteredPulls.length}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 pb-2">
                  {aiDiagnosedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setAiOnly((v) => !v);
                        if (activeTab !== 'actions') switchTab('actions');
                      }}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                        aiOnly
                          ? 'git-badge-fail'
                          : 'border-op-border bg-op-surface text-op-muted hover:text-op-fg'
                      }`}
                    >
                      <Sparkles className="h-3.5 w-3.5 text-rose-500" />
                      <span>AI Alerts ({aiDiagnosedCount})</span>
                    </button>
                  )}

                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-op-muted" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search SHA, branch, author..."
                      className="w-60 sm:w-64 rounded-lg border border-op-border bg-op-input pl-8 pr-3 py-1.5 text-xs text-op-fg focus:border-op-border-strong focus:outline-none"
                    />
                  </div>

                  <button
                    type="button"
                    aria-expanded={filtersOpen}
                    onClick={() => setFiltersOpen((o) => !o)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      filtersOpen || activeFilterCount > 0
                        ? 'border-op-border-strong bg-op-sage-soft text-op-sage'
                        : 'border-op-border bg-op-surface text-op-fg hover:bg-op-raised'
                    }`}
                  >
                    <Filter className="h-3.5 w-3.5" />
                    <span>Filter</span>
                    {activeFilterCount > 0 && (
                      <span className="rounded-full bg-op-accent px-1.5 py-0.2 text-[10px] font-bold text-op-accent-fg">
                        {activeFilterCount}
                      </span>
                    )}
                  </button>

                  {activeFilterCount > 0 && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="inline-flex items-center gap-1 rounded-lg border border-op-border bg-op-surface px-2.5 py-1.5 text-xs font-medium text-op-muted hover:text-op-fg"
                      title="Reset all filters"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Expandable Power-Filter Bar */}
              {filtersOpen && (
                <div
                  role="region"
                  aria-label="Activity filters"
                  className="border-b border-op-border bg-op-raised/50 py-3.5 px-2 flex flex-wrap items-end gap-4"
                >
                  <div className="flex flex-col gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-op-subtle">
                      Status
                    </span>
                    <div className="flex flex-wrap items-center gap-1">
                      {tabStatusChips.map((chip) => (
                        <button
                          key={chip.key}
                          type="button"
                          onClick={() => setStatusFilter(chip.key)}
                          className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                            statusFilter === chip.key
                              ? 'bg-op-accent text-op-accent-fg'
                              : 'border border-op-border bg-op-surface text-op-muted hover:text-op-fg'
                          }`}
                        >
                          {chip.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider text-op-subtle">
                    <span>Branch</span>
                    <select
                      aria-label="Filter by branch"
                      value={branchFilter}
                      onChange={(e) => setBranchFilter(e.target.value)}
                      className="rounded-lg border border-op-border bg-op-input px-2.5 py-1.5 text-xs font-medium text-op-fg normal-case outline-none"
                    >
                      <option value="ALL">All branches</option>
                      {availableBranches.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex flex-col gap-1 text-[10px] font-bold uppercase tracking-wider text-op-subtle">
                    <span>Author</span>
                    <select
                      aria-label="Filter by author"
                      value={authorFilter}
                      onChange={(e) => setAuthorFilter(e.target.value)}
                      className="rounded-lg border border-op-border bg-op-input px-2.5 py-1.5 text-xs font-medium text-op-fg normal-case outline-none"
                    >
                      <option value="ALL">All authors</option>
                      {availableAuthors.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-op-subtle">
                      Timeframe
                    </span>
                    <div className="flex items-center gap-1">
                      {(['ALL', '24H', '7D', '30D'] as TimeWindow[]).map((w) => (
                        <button
                          key={w}
                          type="button"
                          onClick={() => setTimeWindow(w)}
                          className={`rounded-lg px-2 py-1 text-xs font-medium transition-colors ${
                            timeWindow === w
                              ? 'bg-op-accent text-op-accent-fg'
                              : 'border border-op-border bg-op-surface text-op-muted hover:text-op-fg'
                          }`}
                        >
                          {w === 'ALL' ? 'All' : w}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setAiOnly((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      aiOnly
                        ? 'git-badge-fail'
                        : 'border-op-border bg-op-surface text-op-muted hover:text-op-fg'
                    }`}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>AI Diagnosed Only</span>
                  </button>
                </div>
              )}

              {loading ? (
                <div className="github-activity-loading">
                  <span />
                  <span>Loading GitHub Actions, commits &amp; pull logs</span>
                </div>
              ) : activeTab === 'actions' ? (
                /* TAB 1: IDE SPLIT WORKBENCH (flat hairline run list + integrated console) */
                scopedRuns.length === 0 ? (
                  <div className="github-empty-state">
                    <div className="github-empty-art" aria-hidden="true">
                      <PlayCircle className="h-6 w-6" />
                    </div>
                    <span className="github-empty-kicker">No workflow runs recorded</span>
                    <h3>No GitHub Actions runs match</h3>
                    <p>
                      Link a repository or CI/CD source and run Sync GitHub Activity above to inspect workflow logs and AI failure diagnostics.
                    </p>
                    <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
                      <Link to="/projects/new" className="github-empty-action">
                        Link Repository
                      </Link>
                      <Link to="/pipelines" className="github-empty-action">
                        CI/CD Sources
                      </Link>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 git-workbench-shell">
                    {/* Left Hairline Run List */}
                    <div className="git-workbench-list">
                      {scopedRuns.map((run) => {
                        const isFailed = run.status.toUpperCase() === 'FAILED';
                        const isSuccess = run.status.toUpperCase() === 'SUCCESS';
                        const isSelected = selectedRun?.runId === run.runId;
                        return (
                          <button
                            key={run.runId}
                            type="button"
                            data-selected={isSelected}
                            onClick={() => setSelectedRunId(run.runId)}
                            className="git-workbench-row"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                {isFailed ? (
                                  <XCircle className="h-4 w-4 shrink-0 text-rose-500" />
                                ) : isSuccess ? (
                                  <CheckCircle2 className="h-4 w-4 shrink-0 text-op-sage" />
                                ) : (
                                  <Clock className="h-4 w-4 shrink-0 text-amber-500" />
                                )}
                                <span className="truncate text-xs font-bold text-op-fg">
                                  {run.workflowName || run.eventType} #{run.runId}
                                </span>
                              </div>
                              <span
                                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  isFailed
                                    ? 'git-badge-fail'
                                    : isSuccess
                                    ? 'git-badge-pass'
                                    : 'git-badge-warn'
                                }`}
                              >
                                {run.status}
                              </span>
                            </div>

                            <p className="truncate text-xs text-op-muted">{run.commitMessage}</p>

                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-op-subtle">
                              <span className="font-mono text-op-sage">{run.commitSha.slice(0, 7)}</span>
                              <span>·</span>
                              <span className="inline-flex items-center gap-1">
                                <GitBranch className="h-3 w-3" /> {run.branch}
                              </span>
                              {run.durationMs != null && (
                                <>
                                  <span>·</span>
                                  <span>{(run.durationMs / 1000).toFixed(1)}s</span>
                                </>
                              )}
                            </div>

                            {run.aiErrorCategory && (
                              <span className="git-badge-fail inline-flex w-fit items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-semibold">
                                <Sparkles className="h-3 w-3" />
                                {run.aiErrorCategory}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    {/* Right Workbench Pane */}
                    <div className="min-w-0 flex flex-col">
                      {selectedRun && (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-op-border bg-op-raised/50 px-4 py-3">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-sm font-bold text-op-fg">
                                  {selectedRun.workflowName || selectedRun.eventType} · Run #{selectedRun.runId}
                                </h3>
                                {selectedRun.project?.projectName && (
                                  <span className="rounded-full border border-op-border bg-op-surface px-2 py-0.5 text-[10px] font-semibold text-op-muted">
                                    {selectedRun.project.projectName}
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 text-xs text-op-muted">
                                <span className="font-mono text-op-fg">{selectedRun.branch}</span> ·{' '}
                                <span className="font-mono text-op-sage">{selectedRun.commitSha.slice(0, 7)}</span> ·{' '}
                                {selectedRun.author} · {new Date(selectedRun.createdAt).toLocaleString()}
                              </p>
                            </div>
                            <Link
                              to={`/pipelines/${selectedRun.runId}`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-op-border bg-op-surface px-2.5 py-1 text-xs font-semibold text-op-fg hover:bg-op-raised"
                            >
                              <span>Full Pipeline</span>
                              <ExternalLink className="h-3 w-3" />
                            </Link>
                          </div>

                          <PipelineLogInspector
                            run={selectedRun}
                            onAnalyze={handleAnalyzeRun}
                            analyzing={analyzingRunId === selectedRun.runId}
                            embedded
                          />
                        </>
                      )}
                    </div>
                  </div>
                )
              ) : activeTab === 'commits' ? (
                /* TAB 2: CONNECTED GIT GRAPH TIMELINE (instead of separate cards) */
                filteredCommits.length === 0 ? (
                  <div className="github-empty-state">
                    <div className="github-empty-art" aria-hidden="true">
                      <GitCommit className="h-6 w-6" />
                    </div>
                    <span className="github-empty-kicker">Nothing in the stream</span>
                    <h3>No commits match</h3>
                    <p>Link a GitHub repository or adjust filters to inspect commits, linked CI runs, and deployments.</p>
                    <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
                      <Link to="/projects/new" className="github-empty-action">
                        Link Repository
                      </Link>
                      <Link to="/pipelines" className="github-empty-action">
                        CI/CD Sources
                      </Link>
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 rounded-xl border border-op-border bg-op-surface overflow-hidden">
                    <div className="relative pl-8 pr-4 divide-y divide-op-border">
                      <div aria-hidden="true" className="absolute left-5 top-4 bottom-4 w-px bg-op-border" />
                      {filteredCommits.map((commit, idx) => {
                        const pipeline = getPipelineForCommit(commit.commitSha, commit.projectId);
                        const deployment = getDeploymentForCommit(commit.commitSha, commit.projectId);
                        const isSelected = selectedCommit?.commitLogId === commit.commitLogId;
                        const pStatus = pipeline?.status.toUpperCase();

                        return (
                          <div
                            key={commit.commitLogId || idx}
                            onClick={() => {
                              setSelectedPull(null);
                              setSelectedCommit(commit);
                            }}
                            className={`relative py-3.5 pl-4 transition-colors cursor-pointer ${
                              isSelected ? 'bg-op-raised' : 'hover:bg-op-raised/60'
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className={`absolute -left-[17px] top-5 h-2.5 w-2.5 rounded-full border-2 border-op-surface ${
                                pStatus === 'FAILED'
                                  ? 'bg-rose-500'
                                  : pStatus === 'SUCCESS'
                                  ? 'bg-emerald-500'
                                  : 'bg-op-sage'
                              }`}
                            />
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="font-semibold text-op-fg text-sm">{commit.message}</div>
                                <div className="mt-1 flex flex-wrap items-center gap-2.5 text-xs text-op-muted">
                                  <span className="font-mono text-op-sage">{commit.commitSha.substring(0, 7)}</span>
                                  <span>·</span>
                                  <span className="inline-flex items-center gap-1">
                                    <User className="w-3 h-3" /> {commit.author}
                                  </span>
                                  <span>·</span>
                                  <span className="inline-flex items-center gap-1 font-mono">
                                    <GitBranch className="w-3 h-3" /> {commit.branchName}
                                  </span>
                                  <span>·</span>
                                  <span className="inline-flex items-center gap-1">
                                    <Clock className="w-3 h-3" /> {new Date(commit.timestamp).toLocaleString()}
                                  </span>
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 shrink-0">
                                {pipeline && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedRunId(pipeline.runId);
                                      switchTab('actions');
                                    }}
                                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                                      pStatus === 'SUCCESS'
                                        ? 'git-badge-pass'
                                        : pStatus === 'FAILED'
                                        ? 'git-badge-fail'
                                        : 'git-badge-warn'
                                    }`}
                                  >
                                    <PlayCircle className="h-3 w-3" />
                                    {pipeline.workflowName || 'Actions'} · {pipeline.status}
                                  </button>
                                )}
                                {deployment && (
                                  <span className="git-badge-pass inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold">
                                    <Rocket className="h-3 w-3" /> {deployment.environment}
                                  </span>
                                )}
                                {commit.projectName && (
                                  <span className="rounded-full border border-op-border bg-op-raised px-2.5 py-0.5 text-[11px] font-medium text-op-muted">
                                    {commit.projectName}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )
              ) : /* TAB 3: PULL REQUESTS LEDGER TABLE */
              filteredPulls.length === 0 ? (
                <div className="github-empty-state">
                  <div className="github-empty-art" aria-hidden="true">
                    <GitPullRequest className="h-6 w-6" />
                  </div>
                  <span className="github-empty-kicker">No pull requests match</span>
                  <h3>No pull request logs found</h3>
                  <p>
                    Connect a repository or use Sync GitHub Activity above to pull open, merged, and closed pull requests with CI check status.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center justify-center gap-2.5">
                    <Link to="/projects/new" className="github-empty-action">
                      Link Repository
                    </Link>
                    <Link to="/pipelines" className="github-empty-action">
                      CI/CD Sources
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="mt-4 rounded-xl border border-op-border bg-op-surface overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-op-border bg-op-raised/60 text-[10px] font-bold uppercase tracking-wider text-op-subtle">
                        <th className="py-2.5 px-4">Pull Request</th>
                        <th className="py-2.5 px-3">Branches</th>
                        <th className="py-2.5 px-3">Author</th>
                        <th className="py-2.5 px-3">State</th>
                        <th className="py-2.5 px-3">CI Checks</th>
                        <th className="py-2.5 px-4 text-right">Updated</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-op-border text-xs">
                      {filteredPulls.map((pr) => {
                        const linkedRun = getPipelineForCommit(pr.headSha, pr.projectId);
                        const isMerged = pr.state === 'MERGED';
                        const isOpen = pr.state === 'OPEN';
                        const isSelected = selectedPull?.id === pr.id;
                        return (
                          <tr
                            key={pr.id}
                            onClick={() => {
                              setSelectedCommit(null);
                              setSelectedPull(pr);
                            }}
                            className={`cursor-pointer transition-colors ${
                              isSelected ? 'bg-op-raised' : 'hover:bg-op-raised/50'
                            }`}
                          >
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2.5 min-w-[220px]">
                                {isMerged ? (
                                  <GitMerge className="h-4 w-4 shrink-0 text-purple-400" />
                                ) : (
                                  <GitPullRequest className={`h-4 w-4 shrink-0 ${isOpen ? 'text-op-sage' : 'text-op-muted'}`} />
                                )}
                                <div className="min-w-0">
                                  <div className="font-semibold text-op-fg">
                                    <span className="font-mono text-op-muted mr-1.5">#{pr.prNumber}</span>
                                    {pr.title}
                                  </div>
                                  {linkedRun?.aiRootCause && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedRunId(linkedRun.runId);
                                        switchTab('actions');
                                      }}
                                      className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-rose-500 hover:underline"
                                    >
                                      <Sparkles className="h-3 w-3" />
                                      <span>AI: {linkedRun.aiErrorCategory || 'Inspect CI Failure'} →</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-3 font-mono text-[11px] text-op-muted whitespace-nowrap">
                              {pr.sourceBranch} <ArrowRight className="inline h-3 w-3 mx-0.5 opacity-50" /> {pr.targetBranch}
                            </td>
                            <td className="py-3 px-3 text-op-fg whitespace-nowrap">{pr.author}</td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  isMerged
                                    ? 'git-badge-merged'
                                    : isOpen
                                    ? 'git-badge-open'
                                    : 'git-badge-closed'
                                }`}
                              >
                                {pr.state}
                              </span>
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              {pr.checksStatus && pr.checksStatus !== 'UNKNOWN' ? (
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                    pr.checksStatus === 'SUCCESS'
                                      ? 'git-badge-pass'
                                      : pr.checksStatus === 'FAILED'
                                      ? 'git-badge-fail'
                                      : 'git-badge-warn'
                                  }`}
                                >
                                  {pr.checksStatus}
                                </span>
                              ) : (
                                <span className="text-op-subtle">—</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right text-op-muted whitespace-nowrap">
                              {new Date(pr.updatedAt).toLocaleString()}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Commit Detail Sidebar */}
        <div
          className={`github-detail-panel fixed right-4 top-20 bottom-4 w-full max-w-[430px] bg-op-surface border border-op-border shadow-2xl transition-transform duration-300 transform ${
            selectedCommit ? 'translate-x-0' : 'translate-x-full'
          } overflow-y-auto z-20 flex flex-col text-op-fg`}
        >
          {selectedCommit &&
            (() => {
              const pipeline = getPipelineForCommit(selectedCommit.commitSha, selectedCommit.projectId);
              const deployment = getDeploymentForCommit(selectedCommit.commitSha, selectedCommit.projectId);

              return (
                <>
                  <div className="flex items-center justify-between p-5 border-b border-op-border sticky top-0 bg-op-surface z-10">
                    <h3 className="text-lg font-bold flex items-center gap-2">
                      <GitCommit className="w-5 h-5 text-op-sage" /> Commit Trace
                    </h3>
                    <button
                      onClick={() => setSelectedCommit(null)}
                      className="p-1.5 hover:bg-op-raised rounded-lg text-op-muted transition-colors"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="p-5 flex-1 space-y-6">
                    <div>
                      <h4 className="font-bold text-base mb-2">{selectedCommit.message}</h4>
                      <div className="flex flex-col gap-2 text-xs text-op-muted bg-op-raised p-4 rounded-xl border border-op-border">
                        <div className="flex justify-between gap-2">
                          <span>SHA</span>
                          <span className="font-mono text-op-sage truncate">{selectedCommit.commitSha}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span>Project</span>
                          <span className="font-bold text-op-fg">{selectedCommit.projectName}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span>Author</span>
                          <span>{selectedCommit.author}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span>Branch</span>
                          <span>{selectedCommit.branchName}</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span>Date</span>
                          <span>{new Date(selectedCommit.timestamp).toLocaleString()}</span>
                        </div>
                      </div>
                    </div>

                    <div>
                      <h4 className="text-xs font-bold uppercase tracking-wider text-op-muted mb-4">
                        Lifecycle Trace
                      </h4>

                      <div className="relative pl-6 space-y-6">
                        <div className="absolute left-[11px] top-2 bottom-2 w-0.5 bg-op-border" />

                        <div className="relative">
                          <div className="absolute -left-[29px] bg-op-accent w-5 h-5 rounded-full border-4 border-op-surface" />
                          <div className="font-bold text-sm text-op-fg">Code Committed</div>
                          <div className="text-xs text-op-muted">
                            {new Date(selectedCommit.timestamp).toLocaleString()}
                          </div>
                        </div>

                        {pipeline ? (
                          <div className="relative space-y-2">
                            <div
                              className={`absolute -left-[29px] w-5 h-5 rounded-full border-4 border-op-surface ${
                                pipeline.status === 'SUCCESS'
                                  ? 'bg-emerald-500'
                                  : pipeline.status === 'FAILED'
                                  ? 'bg-rose-500'
                                  : 'bg-amber-500'
                              }`}
                            />
                            <div className="font-bold text-sm flex items-center gap-2">
                              <PlayCircle className="w-4 h-4" /> {pipeline.workflowName || 'Pipeline'} #{pipeline.runId}
                            </div>
                            <div className="text-xs text-op-muted">
                              {pipeline.status} • {pipeline.durationMs ? `${(pipeline.durationMs / 1000).toFixed(1)}s` : 'N/A'}
                            </div>
                            {pipeline.aiRootCause && (
                              <div className="git-ai-callout rounded-r-xl p-3 text-xs space-y-1.5">
                                <div className="font-bold text-rose-500 flex items-center gap-1">
                                  <AlertTriangle className="h-3.5 w-3.5" /> AI Error Explanation
                                </div>
                                <p className="text-op-fg">
                                  <RichInlineText text={pipeline.aiRootCause} />
                                </p>
                                {pipeline.aiRemediation && (
                                  <>
                                    <div className="font-bold text-op-sage flex items-center gap-1 pt-1">
                                      <Wrench className="h-3.5 w-3.5" /> How to rectify
                                    </div>
                                    <p className="text-op-fg whitespace-pre-line">
                                      <RichInlineText text={pipeline.aiRemediation} />
                                    </p>
                                  </>
                                )}
                              </div>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedRunId(pipeline.runId);
                                setSelectedCommit(null);
                                switchTab('actions');
                              }}
                              className="text-xs font-semibold text-op-sage hover:underline"
                            >
                              Open Actions Logs →
                            </button>
                          </div>
                        ) : (
                          <div className="relative opacity-50">
                            <div className="absolute -left-[29px] bg-op-subtle w-5 h-5 rounded-full border-4 border-op-surface" />
                            <div className="font-bold text-sm text-op-muted">No Pipeline Run Found</div>
                          </div>
                        )}

                        {deployment ? (
                          <div className="relative">
                            <div
                              className={`absolute -left-[29px] w-5 h-5 rounded-full border-4 border-op-surface ${
                                isSuccessfulDeployment(deployment.status) ? 'bg-emerald-500' : 'bg-amber-500'
                              }`}
                            />
                            <div className="font-bold text-sm flex items-center gap-2">
                              <Rocket className="w-4 h-4" /> Deployment #{deployment.id}
                            </div>
                            <div className="text-xs text-op-muted mt-1">
                              Environment: {deployment.environment} • Status: {deployment.status}
                            </div>
                          </div>
                        ) : (
                          <div className="relative opacity-50">
                            <div className="absolute -left-[29px] bg-op-subtle w-5 h-5 rounded-full border-4 border-op-surface" />
                            <div className="font-bold text-sm text-op-muted">No Deployment Found</div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </>
              );
            })()}
        </div>

        {/* Pull Request Detail Sidebar */}
        <div
          className={`github-detail-panel fixed right-4 top-20 bottom-4 w-full max-w-[430px] bg-op-surface border border-op-border shadow-2xl transition-transform duration-300 transform ${
            selectedPull ? 'translate-x-0' : 'translate-x-full'
          } overflow-y-auto z-20 flex flex-col text-op-fg`}
        >
          {selectedPull &&
            (() => {
              const linkedRun = getPipelineForCommit(selectedPull.headSha, selectedPull.projectId);
              return (
                <>
                  <div className="flex items-center justify-between p-5 border-b border-op-border sticky top-0 bg-op-surface z-10">
                    <h3 className="text-lg font-bold flex items-center gap-2">
                      <GitPullRequest className="w-5 h-5 text-op-sage" /> PR #{selectedPull.prNumber}
                    </h3>
                    <button
                      onClick={() => setSelectedPull(null)}
                      className="p-1.5 hover:bg-op-raised rounded-lg text-op-muted transition-colors"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="p-5 flex-1 space-y-5">
                    <div>
                      <h4 className="font-bold text-base mb-2">{selectedPull.title}</h4>
                      <div className="flex flex-col gap-2 text-xs text-op-muted bg-op-raised p-4 rounded-xl border border-op-border">
                        <div className="flex justify-between">
                          <span>State</span>
                          <span className="font-bold text-op-fg">{selectedPull.state}</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Branches</span>
                          <span className="font-mono text-op-fg">
                            {selectedPull.sourceBranch} → {selectedPull.targetBranch}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Author</span>
                          <span>{selectedPull.author}</span>
                        </div>
                        {selectedPull.headSha && (
                          <div className="flex justify-between">
                            <span>Head SHA</span>
                            <span className="font-mono text-op-sage">{selectedPull.headSha.slice(0, 10)}</span>
                          </div>
                        )}
                        <div className="flex justify-between">
                          <span>CI Checks</span>
                          <span className="font-semibold">{selectedPull.checksStatus || 'UNKNOWN'}</span>
                        </div>
                      </div>
                    </div>

                    {selectedPull.bodySummary && (
                      <div className="rounded-xl border border-op-border bg-op-raised/50 p-3.5 text-xs text-op-muted whitespace-pre-wrap">
                        {selectedPull.bodySummary}
                      </div>
                    )}

                    {selectedPull.htmlUrl && (
                      <a
                        href={selectedPull.htmlUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-op-sage hover:underline"
                      >
                        <span>View Pull Request on GitHub</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}

                    {linkedRun && (
                      <div className="rounded-xl border border-op-border bg-op-raised/60 p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-op-fg">
                            {linkedRun.workflowName || 'CI Run'} #{linkedRun.runId}
                          </span>
                          <span className="text-[11px] font-bold uppercase text-op-muted">{linkedRun.status}</span>
                        </div>
                        {linkedRun.aiRootCause && (
                          <div className="git-ai-callout rounded-r-xl p-3 text-xs space-y-1.5">
                            <div className="font-bold text-rose-500">How the error occurred</div>
                            <p className="text-op-fg">
                              <RichInlineText text={linkedRun.aiRootCause} />
                            </p>
                            {linkedRun.aiRemediation && (
                              <>
                                <div className="font-bold text-op-sage pt-1">How to rectify it</div>
                                <p className="text-op-fg whitespace-pre-line">
                                  <RichInlineText text={linkedRun.aiRemediation} />
                                </p>
                              </>
                            )}
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedRunId(linkedRun.runId);
                            setSelectedPull(null);
                            switchTab('actions');
                          }}
                          className="w-full rounded-xl bg-op-accent px-3 py-2 text-xs font-semibold text-op-accent-fg hover:bg-op-accent-hover"
                        >
                          Open Workflow Logs
                        </button>
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
        </div>
      </div>
    </SidebarLayout>
  );
};
