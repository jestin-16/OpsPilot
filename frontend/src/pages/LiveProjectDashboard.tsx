import React, { useState, useMemo } from 'react';
import { errorMessage } from '../services/projectApi';
import { SidebarLayout } from '../components/SidebarLayout';
import { api } from '../services/api';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useProject } from '../context/ProjectContext';
import { useAuth } from '../context/AuthContext';
import { useMonitoringMetrics } from '../hooks/useMonitoringMetrics';
import { bucketLogs, logTime } from '../lib/logTime';
import { matchesProvider, severityStatus } from '../lib/dashboardUtils';
import { Terminal, CheckCircle, FolderGit2, Activity, Server, Edit3, Save, Lock, GitCommit } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip as RTooltip, ResponsiveContainer, CartesianGrid, AreaChart, Area, LineChart, Line } from 'recharts';
import { Responsive, WidthProvider } from 'react-grid-layout/legacy';
import { breakpoints, columns, monitoringLayouts } from '../lib/monitoringLayout';
import type { Layout, ResponsiveLayouts } from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';

const ResponsiveGridLayout = WidthProvider(Responsive);

export const LiveProjectDashboard: React.FC = () => {
  const { user } = useAuth();
  const { currentProjectId, projects, selectProject, projectsLoading, projectsError } = useProject();
  const selectedProjectId = currentProjectId ?? 'ALL';
  const queryClient = useQueryClient();
  const { metrics, limited, history, source, error: metricsError } = useMonitoringMetrics('prometheus', 3000);
  const logQuery = useQuery({
    queryKey: ['monitoring-logs', user?.id, selectedProjectId],
    queryFn: () => api.getLogs({ providerName: 'ALL', projectId: currentProjectId ?? undefined }),
    enabled: !projectsLoading && !projectsError,
    refetchInterval: 3000,
    retry: false,
  });
  const commitQuery = useQuery({
    queryKey: ['monitoring-commits', user?.id, selectedProjectId],
    queryFn: () => api.getCommits(selectedProjectId),
    enabled: !projectsLoading && !projectsError,
    refetchInterval: 30000,
    retry: false,
  });
  const [syncNotice, setSyncNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const { mutate: syncCommits, isPending: isSyncing } = useMutation({
    mutationFn: (id: number | 'ALL') => api.syncCommits(id),
    onSuccess: async (result, id) => {
      await queryClient.invalidateQueries({ queryKey: ['monitoring-commits', user?.id, id] });
      setSyncNotice({ kind: 'ok', text: result.warning || `Synced ${result.synced_count} commits.` });
    },
    onError: (err) => setSyncNotice({ kind: 'error', text: errorMessage(err, 'Failed to sync commits') }),
  });
  const unavailable = [projectsError && 'Projects', logQuery.isError && 'Logs',
    commitQuery.isError && 'Commits', metricsError && 'Metrics'].filter(Boolean);
  const commits = commitQuery.data ?? [];
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [activeLogTab, setActiveLogTab] = useState<'UNIFIED' | 'AWS' | 'OCI' | 'LOKI' | 'CICD'>('UNIFIED');
  
  const [isEditMode, setIsEditMode] = useState(false);
  const [layoutError, setLayoutError] = useState(false);

  const [layouts, setLayouts] = useState<ResponsiveLayouts>(() => {
    try {
      const saved = localStorage.getItem('opspilot_dashboard_layout_v2');
      return monitoringLayouts(saved ? JSON.parse(saved) : undefined);
    } catch {
      return monitoringLayouts(undefined);
    }
  });

  const onLayoutChange = (_layout: Layout, allLayouts: ResponsiveLayouts) => {
    if (!isEditMode) return;
    setLayouts(allLayouts);
    try {
      localStorage.setItem('opspilot_dashboard_layout_v2', JSON.stringify(allLayouts));
      setLayoutError(false);
    } catch {
      setLayoutError(true);
    }
  };

  const getProviderBadge = (source?: string) => {
    const s = source?.toLowerCase() || 'local';
    if (s === 'aws') return <span className="px-1.5 py-[1px] rounded bg-op-raised text-orange-500 font-bold text-[10px] uppercase tracking-wider">AWS</span>;
    if (s === 'oci') return <span className="px-1.5 py-[1px] rounded bg-op-raised text-red-500 font-bold text-[10px] uppercase tracking-wider">OCI</span>;
    if (s === 'loki') return <span className="px-1.5 py-[1px] rounded bg-op-raised text-blue-500 font-bold text-[10px] uppercase tracking-wider">Loki</span>;
    if (s === 'elasticsearch') return <span className="px-1.5 py-[1px] rounded bg-op-raised text-emerald-500 font-bold text-[10px] uppercase tracking-wider">ELK</span>;
    return <span className="px-1.5 py-[1px] rounded bg-op-raised text-op-muted font-bold text-[10px] uppercase tracking-wider">{source || 'Local'}</span>;
  };

  const filteredLogs = useMemo(() => {
    const provider = activeLogTab === 'CICD' ? 'GITHUB' : activeLogTab === 'OCI' ? 'ORACLE_CLOUD' : activeLogTab;
    return (logQuery.data ?? []).filter(log =>
      (!errorsOnly || severityStatus(log.logLevel) !== 'success') &&
      (provider === 'UNIFIED' || matchesProvider(log.providerSource, provider))
    );
  }, [logQuery.data, errorsOnly, activeLogTab]);

  const histogramData = useMemo(() => bucketLogs(filteredLogs), [filteredLogs]);
  const errorCount = filteredLogs.filter(l => severityStatus(l.logLevel) === 'error').length;

  return (
    <SidebarLayout>
      <div className="live-dashboard min-h-screen -m-2 p-6 font-sans overflow-x-hidden">
        <div className="max-w-[1600px] mx-auto space-y-4">
          
          {layoutError && <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">Layout changes could not be saved on this device.</p>}
          {unavailable.length > 0 && <p role="alert" className="text-sm text-amber-700 dark:text-amber-300">Unavailable or out of date: {unavailable.join(', ')}</p>}
          {syncNotice && (
            <div role={syncNotice.kind === 'error' ? 'alert' : 'status'} className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2 text-xs font-semibold ${syncNotice.kind === 'error' ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'}`}>
              <span>{syncNotice.text}</span>
              <button type="button" onClick={() => setSyncNotice(null)} aria-label="Dismiss notice" className="font-bold opacity-70 hover:opacity-100 cursor-pointer">×</button>
            </div>
          )}
          {/* Top Bar */}
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-op-surface p-3 rounded-xl border border-op-border shadow-md relative z-10">
            <div>
              <h1 className="text-lg font-bold text-op-fg flex items-center gap-2">
                <Activity className="w-4 h-4 text-emerald-700" />
                Live Monitoring
              </h1>
              <p className="mt-1 text-xs text-op-muted">System metrics · {metrics ? source : 'Awaiting data'}. Project selection applies to logs and commits.</p>
            </div>
            
            <div className="flex flex-wrap items-center gap-2 max-w-full">
              <button 
                onClick={() => setIsEditMode(!isEditMode)}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-bold border transition-colors ${
                  isEditMode ? 'bg-op-raised text-op-fg border-slate-600' : 'bg-transparent text-op-muted border-transparent hover:bg-op-raised'
                }`}
              >
                {isEditMode ? <><Save className="w-3.5 h-3.5"/> Lock Grid</> : <><Edit3 className="w-3.5 h-3.5"/> Edit Grid</>}
              </button>

              <div className="flex min-w-0 max-w-full items-center gap-2 bg-op-canvas px-3 py-1.5 rounded-lg border border-op-border">
                <FolderGit2 className="w-3.5 h-3.5 text-op-muted" />
                <select
                  value={selectedProjectId}
                  onChange={(e) => selectProject(e.target.value === 'ALL' ? null : Number(e.target.value))}
                  className="min-w-0 max-w-48 bg-transparent text-xs font-bold text-op-fg focus:outline-none cursor-pointer"
                >
                  <option value="ALL">All Projects</option>
                  {projects.map(p => (
                    <option key={p.id} value={p.id}>{p.projectName}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Draggable Grid Area */}
          <div className="w-full relative">
             {isEditMode && (
               <div className="absolute inset-0 border border-dashed border-slate-700/30 rounded-xl pointer-events-none z-0"></div>
             )}
             
             <ResponsiveGridLayout
               measureBeforeMount
               className={`layout ${isEditMode ? 'is-editable' : ''}`}
               layouts={layouts}
               onLayoutChange={onLayoutChange}
               breakpoints={breakpoints}
               cols={columns}
               containerPadding={[0, 0]}
               rowHeight={30}
               isDraggable={isEditMode}
               isResizable={isEditMode}
               margin={[16, 16]}
             >
                {/* KPI: System CPU */}
                <div key="kpi-health" className={`bg-op-surface rounded-xl border border-op-border flex items-center justify-between p-4 relative ${isEditMode ? 'cursor-move ring-1 ring-emerald-500/50' : ''}`}>
                  <div className="flex flex-col">
                     <div className="flex items-center gap-2 text-xs text-op-muted mb-1 font-medium">
                        <CheckCircle className="w-4 h-4 text-emerald-500" />
                        System CPU
                     </div>
                     <div className="text-2xl font-bold text-op-fg">{metrics ? `${Number(metrics.cpuUsagePercent.toFixed(1))}%` : '—'}</div>
                     <div className="text-[11px] text-op-subtle mt-0.5">{limited ? 'Local JVM' : 'CPU utilization'}</div>
                  </div>
                  {!isEditMode && <Lock className="absolute top-2 right-2 w-3 h-3 text-op-subtle" />}
                </div>

                {/* KPI: Active Requests */}
                <div key="kpi-requests" className={`bg-op-surface rounded-xl border border-op-border flex items-center justify-between p-4 relative ${isEditMode ? 'cursor-move ring-1 ring-emerald-500/50' : ''}`}>
                  <div className="flex flex-col">
                     <div className="flex items-center gap-2 text-xs text-op-muted mb-1 font-medium">
                        <Activity className="w-4 h-4 text-blue-500" />
                        Active Requests
                     </div>
                     <div className="text-2xl font-bold text-op-fg">{limited ? '—' : metrics?.activeRequests ?? '—'}</div>
                     <div className="text-[11px] text-op-subtle mt-0.5">{limited ? 'Requires Prometheus' : 'System-wide'}</div>
                  </div>
                  {!isEditMode && <Lock className="absolute top-2 right-2 w-3 h-3 text-op-subtle" />}
                </div>

                {/* KPI: Recent Errors */}
                <div key="kpi-errors" className={`bg-op-surface rounded-xl border border-op-border flex items-center justify-between p-4 relative ${isEditMode ? 'cursor-move ring-1 ring-emerald-500/50' : ''}`}>
                  <div className="flex flex-col flex-1">
                     <div className="flex items-center gap-2 text-xs text-op-muted mb-1 font-medium">
                        <Server className="w-4 h-4 text-rose-500" />
                        Recent Errors
                     </div>
                     <div className="text-2xl font-bold text-op-fg">{logQuery.data ? errorCount : '—'}</div>
                     <div className="mt-2 w-full max-w-[120px] bg-op-raised rounded-full h-1 flex overflow-hidden">
                       <div className="bg-rose-500 h-1 rounded-full opacity-80" style={{ width: `${Math.min(100, errorCount * 100 / Math.max(1, filteredLogs.length))}%` }}></div>
                     </div>
                  </div>
                  {!isEditMode && <Lock className="absolute top-2 right-2 w-3 h-3 text-op-subtle" />}
                </div>

                {/* Chart: CPU Utilization */}
                <div key="chart-cpu" className={`bg-op-surface rounded-xl border border-op-border flex flex-col p-4 relative ${isEditMode ? 'cursor-move ring-1 ring-emerald-500/50' : ''}`}>
                  <h2 className="text-xs font-medium text-op-muted mb-3 flex items-center gap-2">
                    CPU utilization (%)
                  </h2>
                  <div className="flex-1 min-h-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={history} margin={{ left: -25, right: 0, top: 5, bottom: 0 }}>
                        <defs>
                          <linearGradient id="colorCpu" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="var(--color-op-sage)" stopOpacity={0.2}/>
                            <stop offset="95%" stopColor="var(--color-op-sage)" stopOpacity={0}/>
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-op-border)" />
                        <XAxis dataKey="time" stroke="var(--color-op-muted)" fontSize={11} tickLine={false} axisLine={false} />
                        <YAxis stroke="var(--color-op-muted)" fontSize={11} tickLine={false} axisLine={false} />
                        <RTooltip contentStyle={{ backgroundColor: 'var(--color-op-surface)', borderColor: 'var(--color-op-border)', borderRadius: 12, fontSize: 12, color: 'var(--color-op-fg)' }} itemStyle={{ color: 'var(--color-op-sage)' }} />
                        <Area type="monotone" dataKey="cpu" stroke="var(--color-op-sage)" strokeWidth={1.5} fillOpacity={1} fill="url(#colorCpu)" />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Chart: Memory Utilization */}
                <div key="chart-memory" className={`bg-op-surface rounded-xl border border-op-border flex flex-col p-4 relative ${isEditMode ? 'cursor-move ring-1 ring-emerald-500/50' : ''}`}>
                  <h2 className="text-xs font-medium text-op-muted mb-3 flex items-center gap-2">
                    Memory used (MB)
                  </h2>
                  <div className="flex-1 min-h-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={history} margin={{ left: -25, right: 0, top: 5, bottom: 0 }}>
                        <defs>
                          <linearGradient id="colorMem" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="var(--color-op-sage)" stopOpacity={0.2}/>
                            <stop offset="95%" stopColor="var(--color-op-sage)" stopOpacity={0}/>
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-op-border)" />
                        <XAxis dataKey="time" stroke="var(--color-op-muted)" fontSize={11} tickLine={false} axisLine={false} />
                        <YAxis stroke="var(--color-op-muted)" fontSize={11} tickLine={false} axisLine={false} />
                        <RTooltip contentStyle={{ backgroundColor: 'var(--color-op-surface)', borderColor: 'var(--color-op-border)', borderRadius: 12, fontSize: 12, color: 'var(--color-op-fg)' }} itemStyle={{ color: 'var(--color-op-sage)' }} />
                        <Area type="monotone" dataKey="memory" stroke="var(--color-op-sage)" strokeWidth={1.5} fillOpacity={1} fill="url(#colorMem)" />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Chart: Network Traffic */}
                <div key="chart-network" className={`bg-op-surface rounded-xl border border-op-border flex flex-col p-4 relative ${isEditMode ? 'cursor-move ring-1 ring-emerald-500/50' : ''}`}>
                  <h2 className="text-xs font-medium text-op-muted mb-3 flex items-center gap-2">
                    Active requests {limited && '· Requires Prometheus'}
                  </h2>
                  <div className="flex-1 min-h-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={limited ? [] : history} margin={{ left: -25, right: 0, top: 5, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-op-border)" />
                        <XAxis dataKey="time" stroke="var(--color-op-muted)" fontSize={11} tickLine={false} axisLine={false} />
                        <YAxis stroke="var(--color-op-muted)" fontSize={11} tickLine={false} axisLine={false} />
                        <RTooltip contentStyle={{ backgroundColor: 'var(--color-op-surface)', borderColor: 'var(--color-op-border)', borderRadius: 12, fontSize: 12, color: 'var(--color-op-fg)' }} itemStyle={{ color: '#f59e0b' }} />
                        <Line type="monotone" dataKey="requests" stroke="#f59e0b" strokeWidth={1.5} dot={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Chart: Log Volume Histogram */}
                <div key="chart-volume" className={`bg-op-surface rounded-xl border border-op-border flex flex-col p-4 relative ${isEditMode ? 'cursor-move ring-1 ring-emerald-500/50' : ''}`}>
                  <h2 className="text-xs font-medium text-op-muted mb-3 flex items-center gap-2">
                    Log Volume (5m buckets)
                  </h2>
                  <div className="flex-1 min-h-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={histogramData} margin={{ left: -25, right: 0, top: 5, bottom: 0 }} barCategoryGap="20%">
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--color-op-border)" />
                        <XAxis dataKey="time" stroke="var(--color-op-muted)" fontSize={11} tickLine={false} axisLine={false} />
                        <YAxis stroke="var(--color-op-muted)" fontSize={11} tickLine={false} axisLine={false} />
                        <RTooltip cursor={{fill: 'var(--color-op-border)'}} contentStyle={{ backgroundColor: 'var(--color-op-surface)', borderColor: 'var(--color-op-border)', borderRadius: 12, fontSize: 12, color: 'var(--color-op-fg)' }} />
                        <Bar dataKey="info" stackId="a" fill="var(--color-op-sage)" name="Info" radius={[0, 0, 0, 0]} />
                        <Bar dataKey="warn" stackId="a" fill="#f59e0b" name="Warn" radius={[0, 0, 0, 0]} />
                        <Bar dataKey="error" stackId="a" fill="#ef4444" name="Error" radius={[2, 2, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* Log Terminal */}
                <div key="log-terminal" className={`bg-op-canvas rounded-xl border border-op-border shadow-lg flex flex-col h-full relative ${isEditMode ? 'cursor-move ring-1 ring-emerald-500/50' : ''}`}>
                  <div className="flex flex-col border-b border-op-border bg-op-surface rounded-t-xl">
                    <div className="px-4 py-2.5 flex flex-wrap gap-2 justify-between items-center">
                      <div className="flex items-center gap-2">
                        <Terminal className="w-3.5 h-3.5 text-op-subtle" />
                        <h2 className="text-xs font-medium text-op-muted">Live Log Stream</h2>
                      </div>
                      <div className="flex items-center gap-3">
                        <label className="flex items-center gap-2 cursor-pointer group">
                          <input type="checkbox" className="sr-only peer" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} />
                          <div className={`w-7 h-3.5 peer-focus-visible:ring-2 rounded-full transition-colors flex items-center px-0.5 ${errorsOnly ? 'bg-rose-500' : 'bg-op-raised'}`}>
                            <div className={`w-2.5 h-2.5 rounded-full bg-op-fg transition-transform ${errorsOnly ? 'translate-x-3.5' : 'translate-x-0'}`} />
                          </div>
                          <span className="text-[11px] font-medium text-op-subtle group-hover:text-op-muted transition-colors">Errors & Warns</span>
                        </label>
                      </div>
                    </div>

                    <div className="flex px-2 gap-1 border-t border-op-border pt-1.5 overflow-x-auto scrollbar-hide bg-op-canvas">
                      <button 
                        onClick={() => setActiveLogTab('UNIFIED')}
                        className={`px-3 py-1.5 text-[11px] font-medium rounded-t-lg transition-colors whitespace-nowrap ${activeLogTab === 'UNIFIED' ? 'bg-op-surface text-op-fg border-t border-x border-op-border' : 'text-op-subtle hover:text-op-muted hover:bg-op-surface'}`}
                      >
                        Unified Stream
                      </button>
                      <button 
                        onClick={() => setActiveLogTab('AWS')}
                        className={`px-3 py-1.5 text-[11px] font-medium rounded-t-lg transition-colors whitespace-nowrap ${activeLogTab === 'AWS' ? 'bg-op-surface text-orange-700 border-t border-x border-op-border' : 'text-op-subtle hover:text-op-muted hover:bg-op-surface'}`}
                      >
                        AWS
                      </button>
                      <button 
                        onClick={() => setActiveLogTab('OCI')}
                        className={`px-3 py-1.5 text-[11px] font-medium rounded-t-lg transition-colors whitespace-nowrap ${activeLogTab === 'OCI' ? 'bg-op-surface text-red-700 border-t border-x border-op-border' : 'text-op-subtle hover:text-op-muted hover:bg-op-surface'}`}
                      >
                        OCI
                      </button>
                      <button 
                        onClick={() => setActiveLogTab('LOKI')}
                        className={`px-3 py-1.5 text-[11px] font-medium rounded-t-lg transition-colors whitespace-nowrap ${activeLogTab === 'LOKI' ? 'bg-op-surface text-blue-700 border-t border-x border-op-border' : 'text-op-subtle hover:text-op-muted hover:bg-op-surface'}`}
                      >
                        Loki
                      </button>
                      <button 
                        onClick={() => setActiveLogTab('CICD')}
                        className={`px-3 py-1.5 text-[11px] font-medium rounded-t-lg transition-colors whitespace-nowrap ${activeLogTab === 'CICD' ? 'bg-op-surface text-op-muted border-t border-x border-op-border' : 'text-op-subtle hover:text-op-muted hover:bg-op-surface'}`}
                      >
                        CI/CD
                      </button>
                    </div>
                  </div>
                  
                  <div className="flex-1 overflow-y-auto p-3 bg-op-canvas rounded-b-xl font-mono text-xs leading-relaxed scrollbar-thin scrollbar-thumb-op-border scrollbar-track-transparent">
                    {filteredLogs.length === 0 ? (
                        <div className="text-op-muted">{logQuery.isError ? 'Logs unavailable' : logQuery.isLoading ? 'Loading logs…' : 'No matching logs'}</div>
                    ) : (
                        filteredLogs.map((log, index) => (
                          <div key={log.logId ?? `${log.timestamp}-${index}`} className="flex flex-col sm:flex-row sm:items-start gap-1 sm:gap-3 py-0.5 hover:bg-op-surface px-2 rounded transition-colors group">
                            <span className="text-op-subtle w-16 shrink-0 select-none">
                              {new Date(logTime(log.timestamp)).toLocaleTimeString([], { hour12: false })}
                            </span>
                            
                            <div className="shrink-0 w-10 flex justify-start">
                              {getProviderBadge(log.providerSource)}
                            </div>

                            <span className={`w-10 shrink-0 font-bold ${
                              severityStatus(log.logLevel) === 'error' ? 'text-rose-600 dark:text-rose-400' :
                              severityStatus(log.logLevel) === 'warning' ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
                            }`}>
                              {log.logLevel}
                            </span>
                            
                            <span className="text-blue-700 dark:text-blue-400 w-28 shrink-0 truncate opacity-90" title={log.sourceService}>
                              {log.sourceService}
                            </span>
                            
                            <span className={`flex-1 break-all ${severityStatus(log.logLevel) === 'error' ? 'text-rose-700 dark:text-rose-300' : 'text-op-muted'}`}>
                              {log.message}
                            </span>
                          </div>
                        ))
                    )}
                  </div>
                </div>

                {/* GitHub Commits Widget */}
                <div key="github-commits" className={`bg-op-canvas rounded-xl border border-op-border shadow-lg flex flex-col h-full relative ${isEditMode ? 'cursor-move ring-1 ring-emerald-500/50' : ''}`}>
                  <div className="px-4 py-3 flex justify-between items-center border-b border-op-border bg-op-surface rounded-t-xl">
                    <div className="flex items-center gap-2">
                      <GitCommit className="w-3.5 h-3.5 text-op-subtle" />
                      <h2 className="text-xs font-medium text-op-muted">GitHub Commits</h2>
                    </div>
                    <button
                      onClick={() => syncCommits(selectedProjectId)}
                      disabled={isSyncing || projectsLoading || projectsError}
                      className="px-2.5 py-1 bg-op-accent/10 hover:bg-op-accent/20 text-op-accent border border-op-accent/20 rounded-lg text-[11px] font-bold uppercase tracking-wider transition-colors disabled:opacity-50 flex items-center gap-1.5"
                    >
                      {isSyncing ? (
                        <>
                          <span className="w-2 h-2 rounded-full border border-op-accent border-t-transparent animate-spin"></span>
                          <span>Syncing...</span>
                        </>
                      ) : (
                        'Sync History'
                      )}
                    </button>
                  </div>
                  
                  <div className="flex-1 overflow-y-auto p-4 bg-op-canvas rounded-b-xl scrollbar-thin scrollbar-thumb-op-border scrollbar-track-transparent">
                    {commits.length === 0 ? (
                        <div className="text-op-muted font-mono text-xs">{commitQuery.isError ? 'Commits unavailable' : commitQuery.isLoading ? 'Loading commits…' : 'No commits found.'}</div>
                    ) : (
                        <div className="relative pl-6">
                          {/* Vertical Line */}
                          <div className="absolute top-4 bottom-4 left-[9px] w-0.5 bg-op-raised z-0"></div>
                          
                          {commits.map((commit) => (
                            <div key={commit.commitLogId} className="relative z-10 flex flex-col gap-1 mb-4 last:mb-0 group">
                              {/* Node */}
                              <div className="absolute left-[-21px] top-1.5 w-3 h-3 rounded-full border-[3px] border-op-surface bg-op-accent group-hover:bg-op-accent-hover group-hover:scale-125 transition-all shadow-sm z-20"></div>
                              
                              <div className="bg-op-surface rounded-xl p-3 border border-op-border group-hover:border-op-accent/30 transition-colors ml-2 shadow-sm">
                                <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-2 mb-2">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="text-op-fg font-semibold text-xs leading-snug">{commit.message}</span>
                                    {commit.projectName && (
                                      <span className="px-1.5 py-[1px] rounded bg-op-accent/10 text-op-accent border border-op-accent/20 font-bold text-[10px] uppercase tracking-wider">
                                        {commit.projectName}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="text-emerald-700 font-mono text-[11px] bg-emerald-400/10 px-2 py-0.5 rounded-full whitespace-nowrap border border-emerald-500/20">
                                      {(commit.commitSha || '').slice(0, 7)}
                                    </span>
                                  </div>
                                </div>
                                
                                <div className="flex flex-wrap items-center gap-3 text-xs text-op-muted">
                                  <span className="flex items-center gap-1.5">
                                    <span className="w-5 h-5 rounded-full bg-op-accent flex items-center justify-center text-op-accent-fg font-bold text-[11px] shadow-sm">
                                      {(commit.author || 'D').charAt(0).toUpperCase()}
                                    </span>
                                    <span className="font-medium text-op-muted">{commit.author || 'DevOps'}</span>
                                  </span>
                                  <span className="flex items-center gap-1 bg-op-canvas px-1.5 py-0.5 rounded border border-op-border">
                                    <FolderGit2 className="w-3 h-3 text-op-subtle" />
                                    {commit.branchName || 'main'}
                                  </span>
                                  <span className="text-op-subtle sm:ml-auto flex items-center gap-1">
                                    {new Date(commit.timestamp).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                                  </span>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                    )}
                  </div>
                </div>

             </ResponsiveGridLayout>
          </div>
        </div>
      </div>
    </SidebarLayout>
  );
};
