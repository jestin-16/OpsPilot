import { useNavigate } from 'react-router-dom';
import React, { useCallback, useEffect, useState, useMemo } from 'react';
import { useLatestRequest } from '../hooks/useLatestRequest';
import { SidebarLayout } from '../components/SidebarLayout';
import { api, type LogEntry, type Project } from '../services/api';
import {
  Search, RefreshCw, AlertCircle,
  Pause, Play, ChevronRight, X, Box, Rocket, Terminal, Activity, Sparkles
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { errorMessage } from '../services/projectApi';
import { logTime } from '../lib/logTime';
import { openAiCopilot } from '../lib/copilotEvents';

export const LogManagement: React.FC = () => {
  const navigate = useNavigate();
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectsError, setProjectsError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Filters
  const [projectId, setProjectId] = useState<string>('ALL');
  const [sourceService, setSourceService] = useState('ALL');
  const [logLevel, setLogLevel] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  // The text box filters loaded logs as you type; the server is queried with the submitted text.
  const [appliedQuery, setAppliedQuery] = useState('');
  const [timeRange, setTimeRange] = useState('1h');

  // State
  const [watching, setWatching] = useState(true);
  const startRequest = useLatestRequest();
  const refreshSeconds = 5;
  const [selectedLog, setSelectedLog] = useState<LogEntry | null>(null);
  const [classifications, setClassifications] = useState<
    Record<number, { category: string; severity: string; confidence: number }>
  >({});
  const startClassification = useLatestRequest();
  const [classifying, setClassifying] = useState(false);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 50;

  const fetchData = useCallback(async () => {
    const isCurrent = startRequest();
    setLoading(true);
    try {
      const logsData = await api.getLogs({
          projectId: projectId !== 'ALL' ? Number(projectId) : undefined,
          sourceService: sourceService !== 'ALL' ? sourceService : undefined,
          logLevel: logLevel !== 'ALL' ? logLevel : undefined,
          query: appliedQuery.trim() !== '' ? appliedQuery.trim() : undefined,
          limit: 1000 // Get up to 1000 for client side pagination/time filtering
        });
      if (!isCurrent()) return;
      setError('');
      setLogs(logsData);
    } catch (err) {
      if (!isCurrent()) return;
      setLogs([]);
      setError(errorMessage(err, 'Failed to search logs'));
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [projectId, sourceService, logLevel, appliedQuery, startRequest]);

  useEffect(() => {
    let active = true;
    api.getProjects().then(data => { if (active) setProjects(data); })
      .catch(() => { if (active) setProjectsError(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    startClassification();
    setClassifying(false);
    setClassifications({});
    setSelectedLog(null);
    setLogs([]);
    void fetchData();
  }, [fetchData, startClassification]);

  useEffect(() => {
    setCurrentPage(1);
  }, [projectId, sourceService, logLevel, searchQuery, timeRange]);

  useEffect(() => {
    if (!watching || loading) return;
    const timer = window.setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        void fetchData();
      }
    }, refreshSeconds * 1000);
    return () => window.clearInterval(timer);
  }, [watching, loading, fetchData]);

  useEffect(() => {
    if (!selectedLog) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSelectedLog(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedLog]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery === appliedQuery) {
      fetchData();
    } else {
      setAppliedQuery(searchQuery); // refetches through the fetchData effect
    }
  };

  const clearLogs = () => {
    setLogs([]);
    startRequest();
    setLoading(false);
    setSelectedLog(null);
  };

  // Live streaming moved to the project logs page, which follows every connected source with reconnect and replay.
  const startStreams = useCallback(() => {
    if (projectId === 'ALL') {
      setError('Select a project to start live streams');
      return;
    }
    navigate(`/projects/${projectId}/logs`);
  }, [projectId, navigate]);

  // Client-side time range filter
  const filteredLogs = useMemo(() => {
    let result = logs;

    if (searchQuery.trim() !== '') {
      const q = searchQuery.toLowerCase();
      result = result.filter(l =>
        l.message?.toLowerCase().includes(q) ||
        l.logLevel?.toLowerCase().includes(q) ||
        l.sourceService?.toLowerCase().includes(q) ||
        l.project?.projectName?.toLowerCase().includes(q)
      );
    }
    if (logLevel !== 'ALL') {
      result = result.filter(l => l.logLevel === logLevel);
    }

    if (timeRange !== 'ALL') {
      const now = new Date().getTime();
      let msToSubtract = 0;
      if (timeRange === '15m') msToSubtract = 15 * 60 * 1000;
      if (timeRange === '1h') msToSubtract = 60 * 60 * 1000;
      if (timeRange === '24h') msToSubtract = 24 * 60 * 60 * 1000;
      if (timeRange === '7d') msToSubtract = 7 * 24 * 60 * 60 * 1000;

      const threshold = now - msToSubtract;
      result = result.filter(log => {
        return logTime(log.timestamp) >= threshold;
      });
    }
    return result;
  }, [logs, timeRange, searchQuery, logLevel]);

  const totalPages = Math.ceil(filteredLogs.length / itemsPerPage);
  useEffect(() => {
    setCurrentPage(page => Math.min(page, Math.max(1, totalPages)));
  }, [totalPages]);

  const paginatedLogs = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredLogs.slice(start, start + itemsPerPage);
  }, [filteredLogs, currentPage]);

  const uniqueServices = useMemo(() => {
    const allServices = new Set<string>();
    // Collect from historical logs
    logs.forEach(log => {
      if (log.sourceService) allServices.add(log.sourceService);
    });
    if (sourceService !== 'ALL') allServices.add(sourceService);
    return Array.from(allServices).sort();
  }, [logs, sourceService]);

  const handleClassifyVisibleErrors = useCallback(async () => {
    const targets = paginatedLogs
      .filter((log) => ['ERROR', 'FATAL', 'CRITICAL', 'WARN', 'WARNING'].includes((log.logLevel || '').toUpperCase()))
      .slice(0, 50);
    const pool = targets.length > 0 ? targets : paginatedLogs.slice(0, 25);
    if (pool.length === 0 || classifying) return;
    const isCurrent = startClassification();
    setError('');
    setClassifying(true);
    setClassifications(prev => {
      const next = { ...prev };
      pool.forEach(log => { delete next[log.logId]; });
      return next;
    });
    try {
      const response = await api.classifyLogsBatch(pool.map((log) => log.message || ''));
      if (!isCurrent()) return;
      if (response.results?.length !== pool.length || ['Offline', 'Unavailable'].includes(response.engineMode)) {
        setError('Log classification is unavailable. Try again later.');
        return;
      }
      if (response.results.some(item => item.category === 'UNCLASSIFIED')) {
        setError('Some logs could not be classified.');
      }
      const next: Record<number, { category: string; severity: string; confidence: number }> = {};
      response.results?.forEach((item, index) => {
        const logItem = pool[index];
        if (logItem && item && item.category && !['NORMAL_TELEMETRY', 'UNCLASSIFIED'].includes(item.category)) {
          next[logItem.logId] = item;
        }
      });
      setClassifications((prev) => ({ ...prev, ...next }));
    } catch (err) {
      if (isCurrent()) setError(errorMessage(err, 'Failed to classify logs with AI engine'));
    } finally {
      if (isCurrent()) setClassifying(false);
    }
  }, [paginatedLogs, classifying, startClassification]);

  const getLevelBadge = (level: string) => {
    const l = level.toUpperCase();
    switch (l) {
      case 'ERROR':
        return <span className="px-2 py-0.5 rounded text-[10px] font-bold tracking-wider bg-rose-500/10 text-rose-500 border border-rose-500/20">ERROR</span>;
      case 'WARN':
        return <span className="px-2 py-0.5 rounded text-[10px] font-bold tracking-wider bg-amber-500/10 text-amber-500 border border-amber-500/20">WARN</span>;
      case 'DEBUG':
        return <span className="px-2 py-0.5 rounded text-[10px] font-bold tracking-wider bg-slate-500/10 text-op-subtle border border-slate-500/20">DEBUG</span>;
      case 'INFO':
      default:
        return <span className="px-2 py-0.5 rounded text-[10px] font-bold tracking-wider bg-sky-500/10 text-sky-500 border border-sky-500/20">INFO</span>;
    }
  };

  const extractTraceId = (msg: string) => {
    const match = msg.match(/trace_id[=:]\s*([a-zA-Z0-9-]+)/i) || msg.match(/\[([a-f0-9]{16,32})\]/);
    return match ? match[1] : null;
  };

  return (
    <SidebarLayout>
      <div className="flex w-full rounded-2xl border border-op-border bg-op-surface animate-fade-in">

        {/* Main Content Area */}
        <div className={`flex flex-col min-w-0 flex-1 rounded-2xl overflow-hidden transition-all duration-300 ${selectedLog ? '@min-[1120px]:pr-[400px]' : ''}`}>

          {/* Header & Controls */}
          <div className="flex-none p-4 sm:p-6 border-b border-op-border">
            <div className="flex flex-wrap gap-4 justify-between items-center mb-6">
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-op-fg flex items-center gap-3">
                  <Terminal className="w-6 h-6 text-op-accent" /> Logs Explorer
                </h1>
                <p className="text-sm font-medium text-op-muted mt-1">
                  Real-time aggregated logs across all your projects and services.
                </p>
              </div>
              <div className="grid w-full grid-cols-2 gap-2 @max-[600px]:[&>button:last-child]:col-span-2 @min-[600px]:flex @min-[600px]:w-auto @min-[600px]:flex-wrap [&>button]:justify-center [&>button]:px-2 [&>button]:text-xs [&>button]:min-h-9">
                <button
                  onClick={startStreams}
                  className={`px-4 py-2 text-sm font-bold rounded-lg flex items-center gap-2 transition-colors bg-op-raised text-op-fg hover:bg-op-border`}
                >
                  <Activity className="w-4 h-4" />
                  LIVE ●
                </button>
                <button
                  onClick={() => setWatching(w => !w)}
                  className={`px-4 py-2 text-sm font-bold rounded-lg flex items-center gap-2 transition-colors ${watching ? 'bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20' : 'bg-op-raised text-op-fg hover:bg-op-border'}`}
                >
                  {watching ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                  {watching ? 'Auto-Refresh' : 'Paused'}
                </button>
                <button
                  onClick={clearLogs}
                  className="px-4 py-2 bg-op-raised hover:bg-op-border text-op-fg text-sm font-bold rounded-lg transition-colors flex items-center gap-2"
                >
                  <X className="w-4 h-4" /> Clear
                </button>
                <button
                  type="button"
                  onClick={() => void handleClassifyVisibleErrors()}
                  disabled={classifying || paginatedLogs.length === 0}
                  className="px-4 py-2 bg-op-sage-soft hover:bg-op-sage/20 border border-op-sage/30 text-op-sage text-sm font-bold rounded-lg transition-colors flex items-center gap-2 disabled:opacity-50"
                >
                  <Sparkles className={`w-4 h-4 ${classifying ? 'animate-pulse' : ''}`} />
                  {classifying ? 'Classifying...' : 'Classify Errors'}
                </button>
                <button
                  onClick={fetchData}
                  className={`px-4 py-2 bg-op-raised hover:bg-op-border text-op-fg text-sm font-bold rounded-lg transition-colors flex items-center gap-2`}
                >
                  <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
                </button>
              </div>
            </div>

            {/* Filter Bar */}
            <form onSubmit={handleSearchSubmit} className="grid grid-cols-1 @min-[540px]:grid-cols-2 @min-[950px]:grid-cols-[2fr_1fr_1fr_1.6fr] gap-3">
              <div className="relative @min-[540px]:col-span-2 @min-[950px]:col-span-1">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-op-muted" />
                <input
                  type="text"
                  aria-label="Search logs"
                  value={searchQuery}
                  onChange={(e) => { setSearchQuery(e.target.value); if (!e.target.value.trim()) setAppliedQuery(''); }}
                  placeholder="Search logs"
                  className="w-full pl-9 pr-4 py-2 bg-op-raised border border-op-border rounded-lg text-sm text-op-fg focus:outline-none focus:border-op-accent focus:ring-1 focus:ring-op-accent"
                />
              </div>

              <select
                aria-label="Filter by project"
                value={projectId}
                onChange={(e) => { setProjectId(e.target.value); setSourceService('ALL'); }}
                className="w-full px-3 py-2 bg-op-raised border border-op-border rounded-lg text-op-fg text-sm focus:outline-none focus:border-op-accent"
              >
                <option value="ALL">{projectsError ? 'Project list unavailable' : 'All Projects'}</option>
                {projects.map(p => (
                  <option key={p.id} value={p.id.toString()}>{p.projectName}</option>
                ))}
              </select>

              <select
                aria-label="Filter by service"
                value={sourceService}
                onChange={(e) => setSourceService(e.target.value)}
                className="w-full px-3 py-2 bg-op-raised border border-op-border rounded-lg text-op-fg text-sm focus:outline-none focus:border-op-accent"
              >
                <option value="ALL">All Services</option>
                {uniqueServices.map(service => (
                  <option key={service} value={service}>{service}</option>
                ))}
              </select>

              <div className="grid grid-cols-2 gap-2 @min-[540px]:col-span-2 @min-[950px]:col-span-1">
                <select
                  aria-label="Filter by log level"
                  value={logLevel}
                  onChange={(e) => setLogLevel(e.target.value)}
                  className="w-full px-3 py-2 bg-op-raised border border-op-border rounded-lg text-op-fg text-sm focus:outline-none focus:border-op-accent"
                >
                  <option value="ALL">All Levels</option>
                  <option value="ERROR">ERROR</option>
                  <option value="WARN">WARN</option>
                  <option value="INFO">INFO</option>
                  <option value="DEBUG">DEBUG</option>
                </select>

                <select
                  aria-label="Filter by time range"
                  value={timeRange}
                  onChange={(e) => setTimeRange(e.target.value)}
                  className="w-full px-3 py-2 bg-op-raised border border-op-border rounded-lg text-op-fg text-sm focus:outline-none focus:border-op-accent"
                >
                  <option value="15m">Last 15m</option>
                  <option value="1h">Last 1h</option>
                  <option value="24h">Last 24h</option>
                  <option value="7d">Last 7d</option>
                  <option value="ALL">All Time</option>
                </select>
              </div>
            </form>
          </div>

          {error && (
            <div className="m-6 p-4 bg-rose-500/10 border border-rose-500/20 rounded-lg flex items-center gap-3 text-rose-500 text-sm">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* Log Table */}
          <div className="max-h-[65dvh] overflow-auto bg-op-surface">
            {loading && logs.length === 0 ? (
              <div className="flex justify-center py-20 text-op-muted">Loading logs...</div>
            ) : filteredLogs.length === 0 ? (
              <div className="flex flex-col items-center justify-center p-10 text-center text-op-muted">
                <Terminal className="w-12 h-12 mb-4 opacity-20" />
                <p>No logs found matching your criteria.</p>
              </div>
            ) : (
              <table className="w-full text-left text-sm font-mono whitespace-nowrap">
                <thead className="sticky top-0 bg-op-surface text-op-muted border-b border-op-border z-10 shadow-sm">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold w-48">Timestamp</th>
                    <th className="py-2.5 px-4 font-semibold w-24">Level</th>
                    <th className="py-2.5 px-4 font-semibold w-40">Service</th>
                    <th className="py-2.5 px-4 font-semibold w-32">Project</th>
                    <th className="py-2.5 px-4 font-semibold">Message</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-op-border text-op-fg">
                  {paginatedLogs.map((log) => (
                    <tr
                      key={log.logId}
                      tabIndex={0}
                      onClick={() => setSelectedLog(log)}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSelectedLog(log); } }}
                      className={`cursor-pointer hover:bg-op-raised/50 focus-visible:outline-none focus-visible:bg-op-raised/70 transition-colors ${selectedLog?.logId === log.logId ? 'bg-op-sage-soft' : ''}`}
                    >
                      <td className="py-2 px-4 text-op-subtle text-xs">
                        {new Date(logTime(log.timestamp)).toLocaleString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', fractionalSecondDigits: 3 })}
                      </td>
                      <td className="py-2 px-4">{getLevelBadge(log.logLevel)}</td>
                      <td className="py-2 px-4 text-op-muted truncate max-w-[160px]">{log.sourceService}</td>
                      <td className="py-2 px-4 text-op-muted truncate max-w-[120px]">{log.project?.projectName || '-'}</td>
                      <td className="py-2 px-4 truncate max-w-xl text-op-fg">
                        <div className="flex items-center gap-2 min-w-0">
                          {classifications[log.logId] && (
                            <span
                              className="shrink-0 rounded-full border border-op-sage/35 bg-op-sage-soft px-2 py-0.5 text-[10px] font-semibold text-op-sage"
                              title={classifications[log.logId].confidence > 0
                                ? `Confidence ${Math.round(classifications[log.logId].confidence * 100)}%`
                                : 'Rule match without a model confidence score'}
                            >
                              {classifications[log.logId].category}
                            </span>
                          )}
                          <span className="truncate">{log.message}</span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex-none p-3 border-t border-op-border bg-op-surface flex flex-wrap gap-3 items-center justify-between">
              <span className="text-sm text-op-muted">Showing {(currentPage - 1) * itemsPerPage + 1} to {Math.min(currentPage * itemsPerPage, filteredLogs.length)} of {filteredLogs.length} logs</span>
              <div className="flex gap-1">
                <button
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                  className="px-3 py-1 bg-op-raised border border-op-border rounded disabled:opacity-50 text-sm text-op-fg"
                >
                  Prev
                </button>
                <span className="px-3 py-1 text-sm text-op-muted">Page {currentPage} of {totalPages}</span>
                <button
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  disabled={currentPage === totalPages}
                  className="px-3 py-1 bg-op-raised border border-op-border rounded disabled:opacity-50 text-sm text-op-fg"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Detail Sidebar */}
        <div role={selectedLog ? 'dialog' : undefined} aria-modal={selectedLog ? 'true' : undefined} aria-label="Log details" className={`fixed right-0 top-0 bottom-0 w-full max-w-[400px] bg-op-surface border-l border-op-border shadow-2xl transition-transform duration-300 transform ${selectedLog ? 'translate-x-0' : 'translate-x-full'} overflow-y-auto z-40 flex flex-col`}>
          {selectedLog && (
            <>
              <div className="flex items-center justify-between p-5 border-b border-op-border bg-op-surface sticky top-0 z-10">
                <h3 className="text-lg font-bold text-op-fg flex items-center gap-2">
                  <Activity className="w-5 h-5 text-op-accent" /> Log Details
                </h3>
                <button type="button" aria-label="Close log details" onClick={() => setSelectedLog(null)} className="p-1.5 hover:bg-op-raised rounded-lg text-op-muted transition-colors">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 space-y-6 flex-1">
                <div className="flex items-center gap-3">
                  {getLevelBadge(selectedLog.logLevel)}
                  <span className="text-sm text-op-muted font-mono">{new Date(logTime(selectedLog.timestamp)).toLocaleString()}</span>
                </div>

                <div className="space-y-4">
                  <div>
                    <label className="text-xs font-bold text-op-muted uppercase tracking-wider mb-1 block">Message</label>
                    <div className="bg-op-surface border border-op-border p-4 rounded-lg text-sm text-op-fg font-mono whitespace-pre-wrap break-words max-h-96 overflow-y-auto">
                      {selectedLog.message}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-bold text-op-muted uppercase tracking-wider mb-1 block">Service</label>
                      <div className="text-sm text-op-fg font-medium">{selectedLog.sourceService}</div>
                    </div>
                    <div>
                      <label className="text-xs font-bold text-op-muted uppercase tracking-wider mb-1 block">Log ID</label>
                      <div className="text-sm text-op-fg font-mono">#{selectedLog.logId}</div>
                    </div>
                  </div>

                  {extractTraceId(selectedLog.message) && (
                    <div>
                      <label className="text-xs font-bold text-op-muted uppercase tracking-wider mb-1 block">Trace ID</label>
                      <div className="text-sm text-op-accent font-mono bg-op-accent/10 px-2 py-1 rounded w-fit">
                        {extractTraceId(selectedLog.message)}
                      </div>
                    </div>
                  )}

                  <hr className="border-op-border" />

                  {/* Context Links */}
                  <div className="space-y-3">
                    <label className="text-xs font-bold text-op-muted uppercase tracking-wider block">Context</label>

                    {selectedLog.project && (
                      <Link to={`/projects/${selectedLog.project.id}`} className="flex items-center gap-3 p-3 bg-op-raised border border-op-border rounded-lg hover:border-op-accent transition-colors group">
                        <Box className="w-4 h-4 text-op-muted group-hover:text-op-accent" />
                        <div>
                          <div className="text-sm font-bold text-op-fg">{selectedLog.project.projectName}</div>
                          <div className="text-xs text-op-muted">Project</div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-op-muted ml-auto" />
                      </Link>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        openAiCopilot(
                          `Analyze log [${selectedLog.logLevel}] from ${selectedLog.sourceService || 'service'}: "${selectedLog.message}"`
                        )
                      }
                      className="w-full flex items-center justify-center gap-2 p-3 rounded-lg border border-op-sage/30 bg-op-sage-soft text-xs font-semibold text-op-sage hover:bg-op-sage/20 transition-colors cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4" />
                      <span>Diagnose with Sovereign AI</span>
                    </button>

                    {selectedLog.deployment && (
                      <Link to={`/deployments/${selectedLog.deployment.id}`} className="flex items-center gap-3 p-3 bg-op-raised border border-op-border rounded-lg hover:border-op-accent transition-colors group">
                        <Rocket className="w-4 h-4 text-op-muted group-hover:text-op-accent" />
                        <div>
                          <div className="text-sm font-bold text-op-fg">Version {selectedLog.deployment.version}</div>
                          <div className="text-xs text-op-muted capitalize">{selectedLog.deployment.environment} Environment</div>
                        </div>
                        <ChevronRight className="w-4 h-4 text-op-muted ml-auto" />
                      </Link>
                    )}
                  </div>

                </div>
              </div>
            </>
          )}
        </div>

      </div>
    </SidebarLayout>
  );
};
