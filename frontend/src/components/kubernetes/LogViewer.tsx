import React, { useState, useEffect, useRef, useMemo } from 'react';
import { usePodWatcher } from '../../hooks/usePodWatcher';
import {
  api,
  type ParsedWatcherLogLine
} from '../../services/api';
import {
  Play,
  Pause,
  ArrowDown,
  Trash2,
  Download,
  Search,
  RefreshCw,
  WifiOff,
  Filter,
  Terminal
} from 'lucide-react';

interface LogViewerProps {
  initialPod?: string;
  onSelectPod?: (pod: string, namespace: string) => void;
  initialNamespace?: string;
  initialContainer?: string;
}

type ConnectionState = 'idle' | 'connected' | 'reconnecting' | 'lost';

const ROW_HEIGHT = 28;
const OVERSCAN = 15;

export const LogViewer: React.FC<LogViewerProps> = ({
  initialPod,
  onSelectPod,
  initialNamespace = 'default',
  initialContainer = 'ALL'
}) => {
  // Pod and Container selection
  const watcher = usePodWatcher(10000);
  const pods = watcher.pods.data ?? [];
  const status = watcher.status.data;
  const watcherMessage = watcher.pods.isError || watcher.status.isError ? 'Could not refresh pod data.'
    : status && !status.connected ? status.message || 'Pod watcher disconnected.' : '';
  const [selection, setSelection] = useState({ name: initialPod, namespace: initialNamespace });
  const activePodObj = pods.find(p => p.name === selection.name && p.namespace === selection.namespace)
    ?? (!selection.name ? pods[0] : undefined);
  const selectedPod = activePodObj?.name ?? '';
  const selectedNamespace = activePodObj?.namespace ?? '';
  const availableContainers = activePodObj?.containers ?? [];
  const [selectedContainer, setSelectedContainer] = useState<string>(initialContainer);

  // Log entries and streaming state
  const [logs, setLogs] = useState<ParsedWatcherLogLine[]>([]);
  const [isFollowing, setIsFollowing] = useState<boolean>(true);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [autoScroll, setAutoScroll] = useState<boolean>(true);
  const [connectionState, setConnectionState] = useState<ConnectionState>('idle');
  const [reconnectAttempts, setReconnectAttempts] = useState<number>(0);

  // Filters & Search
  const [levelFilter, setLevelFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isRegex, setIsRegex] = useState<boolean>(false);

  // Virtualization refs
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState<number>(0);
  const [viewportHeight, setViewportHeight] = useState<number>(600);
  const userScrolledUpRef = useRef<boolean>(false);

  const paused = useRef(false);
  const [retry, setRetry] = useState(0);
  const canStream = !!selectedPod && !!status?.connected;

  useEffect(() => {
    if (!selection.name && selectedPod) {
      setSelection({ name: selectedPod, namespace: selectedNamespace });
      onSelectPod?.(selectedPod, selectedNamespace);
    }
  }, [selection.name, selectedPod, selectedNamespace, onSelectPod]);

  useEffect(() => {
    setLogs([]);
    userScrolledUpRef.current = false;
    setScrollTop(0);
    if (viewportRef.current) viewportRef.current.scrollTop = 0;
  }, [selectedNamespace, selectedPod, selectedContainer]);

  useEffect(() => {
    if (!isFollowing || !canStream) {
      setConnectionState('idle');
      return;
    }
    let active = true;
    let attempts = 0;
    let stream: EventSource;
    let timer: ReturnType<typeof setTimeout>;
    const connect = () => {
      if (!active) return;
      setConnectionState('reconnecting');
      setReconnectAttempts(attempts);
      const url = api.getWatcherStreamUrl(selectedNamespace, selectedPod,
        selectedContainer === 'ALL' ? undefined : selectedContainer, 100);
      const es = new EventSource(url);
      stream = es;
      const connected = () => {
        if (!active || stream !== es) return;
        attempts = 0;
        setConnectionState('connected');
        setReconnectAttempts(0);
      };
      es.addEventListener('open', connected);
      es.addEventListener('CONNECTED', connected);
      es.addEventListener('LOG', (event: MessageEvent) => {
        if (!active || stream !== es || paused.current) return;
        try {
          const line: ParsedWatcherLogLine = JSON.parse(event.data);
          setLogs(previous => [...previous.slice(-9999), line]);
        } catch (err) {
          console.error('Failed to parse incoming SSE log:', err);
        }
      });
      es.onerror = () => {
        if (!active || stream !== es) return;
        es.close();
        attempts++;
        setReconnectAttempts(attempts);
        if (attempts > 10) {
          setConnectionState('lost');
          return;
        }
        setConnectionState('reconnecting');
        timer = setTimeout(connect, Math.min(30000, 1000 * Math.pow(1.8, attempts)));
      };
    };
    connect();
    return () => {
      active = false;
      clearTimeout(timer);
      stream?.close();
    };
  }, [selectedNamespace, selectedPod, selectedContainer, isFollowing, canStream, retry]);

  // 3. Filter and search logs
  const filteredLogs = useMemo(() => {
    let result = logs;

    if (levelFilter !== 'ALL') {
      result = result.filter(l => l.level?.toUpperCase() === levelFilter);
    }

    if (selectedContainer !== 'ALL') {
      result = result.filter(l => l.container === selectedContainer);
    }

    if (searchQuery.trim()) {
      if (isRegex) {
        try {
          const reg = new RegExp(searchQuery, 'i');
          result = result.filter(l => reg.test(l.message) || reg.test(l.raw || ''));
        } catch {
          // If invalid regex, fallback to substring match
          result = result.filter(l => l.message.toLowerCase().includes(searchQuery.toLowerCase()));
        }
      } else {
        const q = searchQuery.toLowerCase();
        result = result.filter(l => l.message.toLowerCase().includes(q) || (l.raw && l.raw.toLowerCase().includes(q)));
      }
    }

    return result;
  }, [logs, levelFilter, selectedContainer, searchQuery, isRegex]);

  // 4. Measure viewport height on resize
  useEffect(() => {
    const updateHeight = () => {
      if (viewportRef.current) {
        setViewportHeight(viewportRef.current.clientHeight);
      }
    };
    updateHeight();
    window.addEventListener('resize', updateHeight);
    return () => window.removeEventListener('resize', updateHeight);
  }, []);

  // 5. Auto-scroll to bottom if enabled and not user-scrolled-up
  useEffect(() => {
    if (autoScroll && !userScrolledUpRef.current && viewportRef.current) {
      viewportRef.current.scrollTop = viewportRef.current.scrollHeight;
    }
  }, [filteredLogs.length, autoScroll]);

  // Handle scroll events for virtualization & auto-scroll detection
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget;
    setScrollTop(target.scrollTop);

    const isNearBottom = target.scrollHeight - target.scrollTop - target.clientHeight < 40;
    userScrolledUpRef.current = !isNearBottom;
    if (isNearBottom && !autoScroll) {
      setAutoScroll(true);
    } else if (!isNearBottom && autoScroll) {
      setAutoScroll(false);
    }
  };

  // Virtualization slice calculation
  const totalItems = filteredLogs.length;
  const totalHeight = totalItems * ROW_HEIGHT;
  const startIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIndex = Math.min(totalItems, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN);
  const visibleItems = filteredLogs.slice(startIndex, endIndex);

  // 6. Action handlers
  const handleClear = () => {
    setLogs([]);
  };

  const handleDownload = () => {
    if (logs.length === 0) return;
    const header = `# OpsPilot Kubernetes Log Export\n# Pod: ${selectedNamespace}/${selectedPod}\n# Container: ${selectedContainer}\n# Exported At: ${new Date().toISOString()}\n# Total Lines: ${logs.length}\n\n`;
    const content = header + logs.map(l => `[${l.timestamp}] [${l.level}] [${l.container}] ${l.message}`).join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${selectedPod || 'k8s'}-logs-${Date.now()}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const getLevelBadge = (level: string) => {
    const lvl = (level || 'INFO').toUpperCase();
    switch (lvl) {
      case 'ERROR':
      case 'FATAL':
        return <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-rose-500/20 text-rose-700 border border-rose-500/30">ERR</span>;
      case 'WARN':
      case 'WARNING':
        return <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-amber-500/20 text-amber-700 border border-amber-500/30">WRN</span>;
      case 'DEBUG':
        return <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-blue-500/20 text-blue-700 border border-blue-500/30">DBG</span>;
      case 'TRACE':
        return <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-purple-500/20 text-purple-700 border border-purple-500/30">TRC</span>;
      default:
        return <span className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-slate-500/20 text-op-muted border border-slate-500/30">INF</span>;
    }
  };

  return (
    <div className="flex flex-col h-full bg-op-surface text-op-fg rounded-xl border border-op-border shadow-2xl overflow-hidden font-mono">
      {/* Top Header & Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 bg-op-surface border-b border-op-border text-xs">
        {/* Left: Pod & Container Selectors */}
        <div className="flex min-w-0 max-w-full items-center gap-2 flex-wrap">
          <div className="flex max-w-full items-center gap-1.5 px-2.5 py-1 rounded-lg bg-op-raised/50 border border-op-border text-op-muted">
            <Terminal className="w-4 h-4 text-emerald-700 shrink-0" />
            <span className="font-semibold text-op-fg">Pod:</span>
            <select
              aria-label="Pod"
              value={activePodObj ? `${selectedNamespace}/${selectedPod}` : ''}
              onChange={(e) => {
                const pod = pods.find(p => `${p.namespace}/${p.name}` === e.target.value);
                if (pod) {
                  setSelection({ name: pod.name, namespace: pod.namespace });
                  setSelectedContainer('ALL');
                  onSelectPod?.(pod.name, pod.namespace);
                }
              }}
              className="min-w-0 bg-transparent border-none text-emerald-700 focus:outline-none cursor-pointer max-w-[200px] truncate"
            >
              {!activePodObj && <option value="" disabled>{selection.name ? 'Selected pod unavailable' : 'No pods'}</option>}
              {pods.map(p => (
                <option key={`${p.namespace}/${p.name}`} value={`${p.namespace}/${p.name}`} className="bg-op-surface text-op-fg">
                  {p.namespace}/{p.name} ({p.status})
                </option>
              ))}
            </select>
          </div>

          <div className="flex max-w-full items-center gap-1.5 px-2.5 py-1 rounded-lg bg-op-raised/50 border border-op-border text-op-muted">
            <span className="text-op-muted">Container:</span>
            <select
              value={selectedContainer}
              onChange={(e) => setSelectedContainer(e.target.value)}
              className="min-w-0 bg-transparent border-none text-cyan-700 focus:outline-none cursor-pointer max-w-[140px] truncate"
            >
              <option value="ALL" className="bg-op-surface text-op-fg">ALL</option>
              {availableContainers.map(c => (
                <option key={c} value={c} className="bg-op-surface text-op-fg">{c}</option>
              ))}
            </select>
          </div>

          {/* Connection State Badge */}
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-op-border text-[11px] font-sans">
            {connectionState === 'idle' && <span>{isFollowing ? 'Waiting for pod' : 'Stopped'}</span>}
            {connectionState === 'connected' && (
              <span className="flex items-center gap-1.5 text-emerald-700 border-emerald-500/30 bg-emerald-500/10">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                {isPaused ? 'Paused' : 'Live Stream'}
              </span>
            )}
            {connectionState === 'reconnecting' && (
              <span className="flex items-center gap-1.5 text-amber-700 border-amber-500/30 bg-amber-500/10">
                <RefreshCw className="w-3 h-3 animate-spin" />
                Reconnecting ({reconnectAttempts})
              </span>
            )}
            {connectionState === 'lost' && (
              <button
                onClick={() => setRetry(value => value + 1)}
                className="flex items-center gap-1.5 text-rose-700 hover:text-rose-700 transition-colors"
                title="Click to reconnect"
              >
                <WifiOff className="w-3 h-3" />
                Disconnected (Retry)
              </button>
            )}
          </div>
          {watcherMessage && (
            <span role="status" className="max-w-full break-words text-[11px] text-amber-700" title={watcherMessage}>
              {watcherMessage}
            </span>
          )}
        </div>

        {/* Right: Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Live Follow Toggle */}
          <button
            onClick={() => setIsFollowing(f => !f)}
            className={`flex items-center gap-1 px-2.5 py-1 rounded border text-xs font-sans transition-colors ${
              isFollowing
                ? 'bg-emerald-500/20 text-emerald-700 border-emerald-500/40 hover:bg-emerald-500/30'
                : 'bg-op-raised/50 text-op-muted border-op-border hover:bg-op-raised'
            }`}
            title={isFollowing ? "Stop following stream" : "Start following stream"}
          >
            <span>{isFollowing ? 'Following' : 'Follow'}</span>
          </button>

          {/* Follow / Pause Toggle */}
          <button
            onClick={() => { paused.current = !isPaused; setIsPaused(!isPaused); }}
            className={`flex items-center gap-1 px-2.5 py-1 rounded border text-xs font-sans transition-colors ${
              isPaused
                ? 'bg-amber-500/20 text-amber-700 border-amber-500/40 hover:bg-amber-500/30'
                : 'bg-op-raised/50 text-op-muted border-op-border hover:bg-op-raised'
            }`}
            title={isPaused ? "Resume Live Stream" : "Pause Live Stream"}
          >
            {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            <span>{isPaused ? 'Resume' : 'Pause'}</span>
          </button>

          {/* Auto-Scroll Toggle */}
          <button
            onClick={() => {
              setAutoScroll(a => !a);
              if (!autoScroll && viewportRef.current) {
                userScrolledUpRef.current = false;
                viewportRef.current.scrollTop = viewportRef.current.scrollHeight;
              }
            }}
            className={`flex items-center gap-1 px-2.5 py-1 rounded border text-xs font-sans transition-colors ${
              autoScroll
                ? 'bg-cyan-500/20 text-cyan-700 border-cyan-500/40'
                : 'bg-op-raised/50 text-op-muted border-op-border hover:bg-op-raised'
            }`}
            title="Auto-scroll to newest line"
          >
            <ArrowDown className="w-3.5 h-3.5" />
            <span>Auto-scroll</span>
          </button>

          {/* Download Logs */}
          <button
            onClick={handleDownload}
            disabled={logs.length === 0}
            className="p-1.5 rounded border border-op-border bg-op-raised/50 text-op-muted hover:bg-op-raised hover:text-op-fg disabled:opacity-40 transition-colors"
            title="Download Logs as .txt"
          >
            <Download className="w-3.5 h-3.5" />
          </button>

          {/* Clear Logs */}
          <button
            onClick={handleClear}
            className="p-1.5 rounded border border-op-border bg-op-raised/50 text-op-muted hover:bg-rose-500/20 hover:text-rose-700 hover:border-rose-500/30 transition-colors"
            title="Clear buffer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Second Toolbar: Search & Level Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 bg-op-raised border-b border-op-border text-xs">
        {/* Search Input */}
        <div className="flex flex-wrap min-w-0 items-center gap-2 flex-1 max-w-md">
          <div className="relative w-full">
            <Search className="w-3.5 h-3.5 text-op-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Search logs... (case-insensitive)"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-op-raised border border-op-border rounded-md pl-8 pr-16 py-1 text-xs text-op-fg placeholder-slate-500 focus:outline-none focus:border-cyan-500/50"
            />
            <button
              onClick={() => setIsRegex(r => !r)}
              className={`absolute right-2 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px] rounded border font-mono transition-colors ${
                isRegex ? 'bg-cyan-500/30 text-cyan-700 border-cyan-500/50' : 'bg-transparent text-op-subtle border-op-border'
              }`}
              title="Toggle Regex mode"
            >
              .*
            </button>
          </div>
          {searchQuery && (
            <span className="text-[11px] text-op-muted shrink-0">
              {filteredLogs.length} matches
            </span>
          )}
        </div>

        {/* Level Filters */}
        <div className="flex items-center gap-1 text-[11px] font-sans">
          <Filter className="w-3 h-3 text-op-subtle mr-1" />
          {['ALL', 'ERROR', 'WARN', 'INFO', 'DEBUG'].map((lvl) => (
            <button
              key={lvl}
              onClick={() => setLevelFilter(lvl)}
              className={`px-2 py-0.5 rounded transition-colors ${
                levelFilter === lvl
                  ? 'bg-cyan-500/20 text-cyan-700 font-semibold border border-cyan-500/40'
                  : 'text-op-muted hover:text-op-fg hover:bg-op-raised/50'
              }`}
            >
              {lvl}
            </button>
          ))}
        </div>

        {/* Total lines count */}
        <div className="text-[11px] text-op-muted font-mono">
          <span>{filteredLogs.length}</span>
          <span className="text-slate-600"> / {logs.length} lines</span>
        </div>
      </div>

      {/* Virtualized Log Display Window */}
      <div
        ref={viewportRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto bg-op-canvas p-2 relative select-text"
        style={{ minHeight: '380px' }}
      >
        {filteredLogs.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-op-subtle py-20 font-sans">
            <Terminal className="w-10 h-10 mb-2 opacity-30 text-cyan-700" />
            <p className="text-sm font-medium">No log entries found</p>
            <p className="text-xs text-slate-600 mt-1">
              {isPaused ? 'Streaming is paused.' : 'Waiting for incoming Kubernetes container output...'}
            </p>
          </div>
        ) : (
          <div style={{ height: `${totalHeight}px`, position: 'relative', width: '100%' }}>
            <div
              style={{
                transform: `translateY(${startIndex * ROW_HEIGHT}px)`,
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
              }}
            >
              {visibleItems.map((log, index) => {
                const actualIndex = startIndex + index;
                const isError = log.level === 'ERROR';
                const isWarn = log.level === 'WARN';

                return (
                  <div
                    key={`${actualIndex}-${log.timestamp}`}
                    className={`flex items-center gap-2.5 px-2 text-[12px] leading-[28px] h-[28px] whitespace-nowrap overflow-hidden text-ellipsis border-b border-white/[0.02] hover:bg-op-sage-soft transition-colors ${
                      isError ? 'bg-rose-950/20 text-rose-700' : isWarn ? 'bg-amber-950/20 text-amber-700' : 'text-op-muted'
                    }`}
                  >
                    {/* Timestamp */}
                    <span className="text-op-subtle text-[11px] shrink-0 font-mono select-none">
                      {log.timestamp ? log.timestamp.split('T')[1]?.replace('Z', '') || log.timestamp : '-'}
                    </span>

                    {/* Level */}
                    <span className="shrink-0">{getLevelBadge(log.level)}</span>

                    {/* Container badge */}
                    <span className="text-cyan-700/80 text-[11px] shrink-0 max-w-[100px] truncate select-none">
                      [{log.container}]
                    </span>

                    {/* Log Message */}
                    <span className="font-mono text-op-fg truncate flex-1" title={log.message}>
                      {log.message}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Status Footer */}
      <div className="flex items-center justify-between px-3 py-1.5 bg-op-surface border-t border-op-border text-[11px] text-op-subtle font-sans">
        <div className="flex items-center gap-3">
          <span>Namespace: <strong className="text-op-muted font-mono">{selectedNamespace}</strong></span>
          <span>Pod: <strong className="text-op-muted font-mono">{selectedPod || 'None'}</strong></span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span>Buffer: <strong className="text-emerald-700 font-mono">{logs.length}</strong> / 10,000</span>
          <span>•</span>
          <span>Rendering: <strong className="text-cyan-700 font-mono">{visibleItems.length}</strong> DOM nodes</span>
        </div>
      </div>
    </div>
  );
};
