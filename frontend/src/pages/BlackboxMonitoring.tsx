import { budget } from '../lib/operations';
import React, { useEffect, useState, useRef, useCallback } from 'react';
import { SidebarLayout } from '../components/SidebarLayout';
import { api, type SloObjectiveStatus } from '../services/api';
import { useProject } from '../context/ProjectContext';
import {
  Activity, Globe, Shield, Terminal,
  XCircle, RefreshCw, ChevronDown,
  Info, MapPin, Layers,
} from 'lucide-react';
import {
  AreaChart, Area, XAxis, YAxis, Tooltip as RTooltip, ResponsiveContainer,
  CartesianGrid, BarChart, Bar,
} from 'recharts';

// ─── Types ────────────────────────────────────────────────────────────────────

interface GeoInfo {
  ip: string; country: string; countryCode: string;
  region: string; city: string; isp: string; org: string;
  as: string; lat: number; lon: number; timezone: string;
}

interface SecurityHeaders {
  hsts: string | null; csp: string | null; xFrameOptions: string | null;
  xContentTypeOpts: string | null; xXSSProtection: string | null;
  referrerPolicy: string | null; permissionsPolicy: string | null;
}

interface HeaderInfo {
  server: string | null; poweredBy: string | null; contentType: string | null;
  cacheControl: string | null; via: string | null;
  xCache: string | null; cdn: string | null;
  security: SecurityHeaders;
  securityScore: number; securityMaxScore: number;
  error?: string;
}

interface ProbeResult {
  success: number; probeSuccess: number;
  httpStatus: number; statusLabel: string;
  duration: number; dnsSeconds: number;
  connectSeconds: number; tlsSeconds: number;
  processSeconds: number; transferSeconds: number;
  sslExpiry: number; httpVersion: string;
  redirects: number; contentLength: number;
  isSSL: boolean; ipProtocol: string;
  tlsCipher: string | null; tlsVersion: string | null;
  certIssuer: string | null; certSubject: string | null;
  certSANs: string | null; certSHA256: string | null;
  resolvedIps: string[]; ipv6Supported: boolean;
  geo?: GeoInfo; headers?: HeaderInfo;
  browser?: {
    consoleErrors: string[];
    waterfallCount: number;
    lcp: number;
    firstPaint: number;
    browserError?: string;
  };
  dnsChain?: string[];

  error?: string;
}

interface TimePoint {
  time: string; latency: number; dns: number;
  tls: number; connect: number; processing: number; transfer: number;
  success: number;
}

interface LogEntry { time: string; text: string; type: 'info' | 'success' | 'error' | 'warn'; }

// ─── Helpers ──────────────────────────────────────────────────────────────────

const REFRESH_OPTIONS = [
  { label: '3s', ms: 3000 }, { label: '5s', ms: 5000 },
  { label: '10s', ms: 10000 }, { label: '30s', ms: 30000 },
];
const fmt = (n: number, d = 0) => n.toFixed(d);

// ─── Sub-components ───────────────────────────────────────────────────────────

const RealBadge = () => (
  <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-bold tracking-wider">LIVE</span>
);

const Panel: React.FC<{
  title: string; subtitle?: string; children: React.ReactNode;
  className?: string; badge?: React.ReactNode; icon?: React.ReactNode;
}> = ({ title, subtitle, children, className = '', badge, icon }) => (
  <div className={`glass-panel rounded-2xl overflow-hidden flex flex-col shadow-sm ${className}`}>
    <div className="flex items-center justify-between px-5 py-4 border-b border-op-border bg-op-raised">
      <div className="flex items-center gap-3 min-w-0">
        {icon && <span className="text-op-accent flex-shrink-0 bg-op-accent/10 p-1.5 rounded-lg">{icon}</span>}
        <span className="text-xs font-bold text-op-fg uppercase tracking-widest truncate">{title}</span>
        {subtitle && <span className="text-[11px] font-medium text-op-muted truncate hidden sm:inline">— {subtitle}</span>}
      </div>
      <div className="flex items-center gap-2 flex-shrink-0">{badge}</div>
    </div>
    <div className="flex-1 p-5">{children}</div>
  </div>
);

const KV: React.FC<{ k: string; v: React.ReactNode; badge?: React.ReactNode }> = ({ k, v, badge }) => (
  <div className="flex items-start justify-between gap-2 py-1.5 border-b border-op-border/60 last:border-0">
    <span className="text-[11px] text-op-muted font-mono flex-shrink-0">{k}</span>
    <div className="flex items-center gap-1.5 flex-wrap justify-end">
      <span className="text-[11px] text-op-fg font-mono text-right break-all">{v || '—'}</span>
      {badge}
    </div>
  </div>
);

const SecurityBar: React.FC<{ score: number; max: number }> = ({ score, max }) => {
  const pct = max > 0 ? (score / max) * 100 : 0;
  const color = pct >= 80 ? 'bg-emerald-500' : pct >= 50 ? 'bg-amber-500' : 'bg-red-500';
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-2 bg-op-raised rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-[11px] font-mono text-op-muted">{score}/{max}</span>
    </div>
  );
};

const StatusPill: React.FC<{ status: number; label: string; probing: boolean }> = ({ status, label, probing }) => {
  if (!probing || label === 'IDLE') return (
    <span className="text-xs text-op-muted border border-op-border rounded px-2 py-0.5 font-mono bg-op-surface">
      {probing ? 'AWAITING RESULT' : label === 'IDLE' ? 'NO DATA' : 'STOPPED'}
    </span>
  );
  const cls = status === 0 ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
    : status < 300 ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
    : status < 400 ? 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30'
    : 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30';
  return <span className={`text-xs font-bold border rounded px-2 py-0.5 font-mono ${cls}`}>{status > 0 ? `HTTP ${status}` : 'DOWN'} · {label}</span>;
};

// ─── Main Dashboard ───────────────────────────────────────────────────────────

export const BlackboxMonitoring: React.FC = () => {
  const { currentProjectId } = useProject();
  const [url, setUrl]                     = useState('https://amazon.in');
  const [probing, setProbing]             = useState(false);
  const [refreshMs, setRefreshMs]         = useState(5000);
  const [showRefreshMenu, setShowRefreshMenu] = useState(false);
  const [target, setTarget] = useState('99.9');
  const [limit, setLimit] = useState('500');
  const [savedSlo, setSavedSlo] = useState<SloObjectiveStatus | null>(null);
  const [sloSaveStatus, setSloSaveStatus] = useState('');
  const [sloBusy, setSloBusy] = useState(false);
  const sloMutationRef = useRef(0);
  const refreshMenuRef = useRef<HTMLDivElement>(null);
  const [history, setHistory]             = useState<TimePoint[]>([]);
  const [current, setCurrent]             = useState<ProbeResult | null>(null);
  const [logs, setLogs]                   = useState<LogEntry[]>([]);
  const [startTime, setStartTime]         = useState(() => Date.now());
  const [elapsedSec, setElapsedSec]       = useState(0);
  const [serviceStatus, setServiceStatus] = useState<'ready' | 'starting' | 'error'>('ready');
  const [serviceError, setServiceError]   = useState<{ title: string; detail: string } | null>(null);
  const logEndRef = useRef<HTMLDivElement>(null);
  const previousProjectRef = useRef<number | null | undefined>(currentProjectId);

  useEffect(() => {
    if (!probing) return;
    const t = setInterval(() => setElapsedSec(Math.floor((Date.now() - startTime) / 1000)), 1000);
    return () => clearInterval(t);
  }, [startTime, probing]);

  const addLog = useCallback((text: string, type: LogEntry['type'] = 'info') => {
    const time = new Date().toLocaleTimeString('en-US', { hour12: false });
    setLogs(prev => [...prev.slice(-199), { time, text, type }]);
  }, []);

  const resetSession = useCallback(() => {
    setStartTime(Date.now()); setElapsedSec(0);
    setHistory([]); setCurrent(null); setLogs([]); setServiceStatus('ready'); setServiceError(null);
  }, []);

  useEffect(() => {
    if (!probing) return;
    let active = true;
    let timeoutId: ReturnType<typeof setTimeout>;
    const controller = new AbortController();

    const run = async () => {
      if (!active) return;
      const ts = new Date().toLocaleTimeString('en-US', { hour12: false });
      try {
        const data: ProbeResult = await api.probeUrl(url, controller.signal, currentProjectId);
        if (!active) return;
        setServiceStatus('ready'); // React skips the render when it is already 'ready'
        setServiceError(null);
        setCurrent(data);
        const latMs = data.duration * 1000;
        const isUp  = data.success === 1.0;
        setHistory(prev => [...prev, {
          time:       ts,
          latency:    +latMs.toFixed(1),
          dns:        +(data.dnsSeconds * 1000).toFixed(1),
          tls:        +(data.tlsSeconds * 1000).toFixed(1),
          connect:    +(data.connectSeconds * 1000).toFixed(1),
          processing: +(data.processSeconds * 1000).toFixed(1),
          transfer:   +(data.transferSeconds * 1000).toFixed(1),
          success:    isUp ? 1 : 0,
        }].slice(-60));

        if (isUp) {
          const geo = data.geo ? ` · 📍 ${data.geo.city}, ${data.geo.countryCode} (${data.geo.isp})` : '';
          const cdn = data.headers?.cdn && data.headers.cdn !== 'None detected' ? ` · CDN: ${data.headers.cdn}` : '';
          addLog(
            `✅ HTTP ${data.httpStatus} · ${fmt(latMs,0)}ms · ${data.httpVersion} · ${data.tlsVersion ?? 'TLS?'}${geo}${cdn}`,
            'success'
          );
        } else {
          addLog(`❌ UNREACHABLE — ${data.resolvedIps?.length ? `resolved ${data.resolvedIps.length} IPs` : 'DNS failed'}`, 'error');
        }
      } catch (err) {
        if (!active) return;
        const e = err as {
          code?: string;
          name?: string;
          message?: string;
          response?: { status?: number; data?: { message?: string; error?: string } };
        } | null;
        if (e?.code === 'ERR_CANCELED' || e?.name === 'CanceledError') return;

        const status = e?.response?.status;
        const serverMsg = e?.response?.data?.message || e?.response?.data?.error;

        if (status === 503 || e?.message?.includes('503') || e?.message?.includes('Network Error')) {
          setServiceStatus('starting');
          setServiceError(null);
          addLog(`⏳ Backend starting up or unreachable (${status ?? 'network'})`, 'warn');
        } else if (status === 401) {
          setServiceStatus('error');
          setServiceError({
            title: 'Session Expired (401)',
            detail: 'Your authentication session is missing or expired. Please sign in again.',
          });
          addLog(`❌ Authentication required (HTTP 401)`, 'error');
          setProbing(false);
          return;
        } else if (status === 403) {
          setServiceStatus('error');
          setServiceError({
            title: 'Access Denied (403)',
            detail: serverMsg || 'Your account role does not have permission to run Blackbox probes.',
          });
          addLog(`❌ Access denied (HTTP 403)${serverMsg ? `: ${serverMsg}` : ''}`, 'error');
          setProbing(false);
          return;
        } else if (status === 400) {
          setServiceStatus('error');
          setServiceError({
            title: 'Invalid Probe Target (400)',
            detail: serverMsg || 'Only public http:// or https:// URLs can be probed.',
          });
          addLog(`❌ Invalid target (HTTP 400)${serverMsg ? `: ${serverMsg}` : ''}`, 'error');
          setProbing(false);
          return;
        } else {
          setServiceStatus('error');
          setServiceError({
            title: status ? `Probe Error (HTTP ${status})` : 'API Unreachable',
            detail: serverMsg || 'The observability service is currently down or unreachable.',
          });
          addLog(`❌ Backend probe failed${status ? ` (HTTP ${status})` : ''}${serverMsg ? `: ${serverMsg}` : ''}`, 'error');
        }
      }

      if (active) {
        timeoutId = setTimeout(run, refreshMs);
      }
    };
    
    run();
    
    return () => {
      active = false;
      controller.abort();
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [probing, url, refreshMs, currentProjectId, addLog]);

  useEffect(() => {
    if (previousProjectRef.current === currentProjectId) return;
    previousProjectRef.current = currentProjectId;
    setHistory([]);
    setCurrent(null);
    setServiceStatus('ready');
    setServiceError(null);
  }, [currentProjectId]);

  useEffect(() => {
    const prefersReducedMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    logEndRef.current?.scrollIntoView?.({ behavior: prefersReducedMotion ? 'auto' : 'smooth', block: 'nearest' });
  }, [logs]);

  useEffect(() => {
    if (!showRefreshMenu) return;
    const onOutside = (e: MouseEvent) => {
      if (refreshMenuRef.current && !refreshMenuRef.current.contains(e.target as Node)) {
        setShowRefreshMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowRefreshMenu(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [showRefreshMenu]);

  // Computed metrics
  const sslDays    = current?.sslExpiry ? Math.max(0, Math.floor((current.sslExpiry - Date.now() / 1000) / 86400)) : null;
  const objective = budget(history, Number(target), Number(limit));
  const last       = history[history.length - 1];
  const prev       = history[history.length - 2];
  const latTrend   = last && prev ? (last.latency > prev.latency ? 'up' : 'down') : null;
  const liveBadge = probing && current && serviceStatus === 'ready' ? <RealBadge /> : null;
  const elapsed    = `${Math.floor(elapsedSec / 60)}m ${elapsedSec % 60}s`;

  useEffect(() => {
    if (!currentProjectId) { setSavedSlo(null); return; }
    let active = true;
    const mutationAtStart = sloMutationRef.current;
    const load = () => {
      api.getSlos(currentProjectId).then(list => {
        if (!active || sloMutationRef.current !== mutationAtStart) return;
        const match = list.find(s => s.probeUrl === url) ?? list.find(s => Boolean(s.probeUrl));
        if (match) {
          setSavedSlo(match);
          setTarget(String(match.availabilityTarget));
          setLimit(String(match.latencyTargetMs));
        } else {
          setSavedSlo(null);
        }
      }).catch(() => {
        if (active && sloMutationRef.current === mutationAtStart) {
          setSloSaveStatus('Could not load saved probe SLOs');
        }
      });
    };
    const timer = setTimeout(load, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [currentProjectId, url]);

  const saveProbeSlo = async () => {
    if (!currentProjectId || sloBusy) return;
    const tVal = Number(target);
    const lVal = Number(limit);
    if (!Number.isFinite(tVal) || tVal <= 0 || tVal >= 100 || !Number.isFinite(lVal) || lVal <= 0) {
      setSloSaveStatus('Enter a target between 0 and 100 and a positive latency limit.');
      return;
    }
    sloMutationRef.current += 1;
    setSloBusy(true);
    setSloSaveStatus('Saving…');
    try {
      let hostLabel = 'probe';
      try { hostLabel = new URL(url).hostname.replace(/[^a-zA-Z0-9._-]/g, '-'); } catch {}
      const created = await api.createSlo(currentProjectId, {
        name: `Blackbox ${hostLabel}`,
        service: hostLabel,
        environment: 'Production',
        probeUrl: url,
        availabilityTarget: tVal,
        latencyTargetMs: lVal,
      });
      setSavedSlo(created);
      setSloSaveStatus('Saved');
    } catch {
      setSloSaveStatus('Could not save objective');
    } finally {
      setSloBusy(false);
    }
  };

  const evaluateSavedSlo = async () => {
    if (!currentProjectId || !savedSlo || !history.length || sloBusy) return;
    setSloBusy(true);
    setSloSaveStatus('Evaluating…');
    try {
      const updated = await api.evaluateProbeSlo(currentProjectId, savedSlo.id,
        history.map(h => ({ success: h.success, latencyMs: h.latency })));
      setSavedSlo(updated);
      setSloSaveStatus(updated.breaching ? 'Breach attributed' : 'Within budget');
    } catch {
      setSloSaveStatus('Could not evaluate probe SLO');
    } finally {
      setSloBusy(false);
    }
  };


  return (
    <SidebarLayout>
      <div className="min-h-screen p-4 sm:p-8 max-w-[1500px] mx-auto space-y-6 font-sans flex flex-col animate-fade-in-up">
        
        {/* Status Banner */}
        {serviceStatus === 'starting' && (
          <div className="bg-amber-500/10 border-l-4 border-amber-500 p-4 rounded shadow-sm flex items-center gap-3">
            <RefreshCw className="w-5 h-5 text-amber-500 animate-spin" />
            <div>
              <h3 className="text-amber-800 dark:text-amber-200 font-bold text-sm">Backend Starting Up...</h3>
              <p className="text-amber-700 dark:text-amber-300 text-xs mt-0.5">The observability service is booting up or downloading browser binaries (Playwright). Please wait...</p>
            </div>
          </div>
        )}

        {serviceStatus === 'error' && (
          <div role="alert" className="bg-rose-500/10 border-l-4 border-rose-500 p-4 rounded shadow-sm flex items-center gap-3">
            <XCircle className="w-5 h-5 text-rose-500" />
            <div>
              <h3 className="text-rose-800 dark:text-rose-200 font-bold text-sm">{serviceError?.title || 'API Unreachable'}</h3>
              <p className="text-rose-700 dark:text-rose-300 text-xs mt-0.5">{serviceError?.detail || 'The backend microservices are currently down or unreachable.'}</p>
            </div>
          </div>
        )}

        {/* ── Top bar ─────────────────────────────────────────────────── */}
        <div className="flex flex-wrap items-center gap-4 p-4 sm:p-5 glass-panel rounded-2xl shadow-sm">
          <div className="flex flex-auto items-center gap-3 flex-wrap min-w-0">
            <div className="flex items-center gap-2 bg-op-raised border border-op-border rounded-xl px-4 py-2.5 flex-auto w-72 min-w-0 max-w-full focus-within:border-op-accent focus-within:ring-2 focus-within:ring-op-accent/20 transition-all shadow-inner">
              <Globe className="w-4 h-4 text-op-muted flex-shrink-0" />
              <input type="text" aria-label="Target URL to probe" value={url} onChange={e => { resetSession(); setUrl(e.target.value); }} disabled={probing}
                placeholder="https://target.com"
                className="bg-transparent text-sm text-op-fg font-medium min-w-0 w-full focus:outline-none placeholder:text-op-subtle disabled:opacity-50" />
            </div>
            {!probing ? (
              <button onClick={() => { resetSession(); setProbing(true); addLog(`▶ Session started → ${url}`, 'info'); }}
                className="flex items-center gap-2 px-5 py-2 bg-op-accent hover:bg-op-accent-hover text-op-accent-fg text-sm font-semibold rounded-lg transition-colors shadow-sm">
                <Activity className="w-4 h-4" /> Start Probing
              </button>
            ) : (
              <button onClick={() => { setProbing(false); addLog('⏹ Session stopped.', 'warn'); }}
                className="flex items-center gap-2 px-5 py-2 bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold rounded-lg transition-colors shadow-sm">
                <XCircle className="w-4 h-4" /> Stop Probing
              </button>
            )}
            <div className="relative" ref={refreshMenuRef}>
              <button type="button" onClick={() => setShowRefreshMenu(m => !m)}
                aria-expanded={showRefreshMenu}
                aria-label="Probe refresh interval"
                className="flex items-center gap-1.5 px-4 py-2 bg-op-surface border border-op-border shadow-sm rounded-lg text-sm font-medium text-op-fg hover:bg-op-raised transition-colors">
                <RefreshCw className="w-4 h-4 text-op-muted" />
                {REFRESH_OPTIONS.find(o => o.ms === refreshMs)?.label}
                <ChevronDown className="w-3.5 h-3.5 text-op-muted" />
              </button>
              {showRefreshMenu && (
                <div className="absolute top-full mt-1.5 left-0 bg-op-surface border border-op-border rounded-lg shadow-xl z-50 w-28 overflow-hidden">
                  {REFRESH_OPTIONS.map(o => (
                    <button type="button" key={o.ms} onClick={() => { setRefreshMs(o.ms); setShowRefreshMenu(false); }}
                      className={`w-full text-left px-4 py-2.5 text-xs font-medium hover:bg-op-raised transition-colors ${refreshMs === o.ms ? 'text-op-accent bg-op-accent/10' : 'text-op-muted'}`}>
                      {o.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            
            <StatusPill status={current?.httpStatus ?? 0} label={current?.statusLabel ?? 'IDLE'} probing={probing} />
            {probing && <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse ring-4 ring-emerald-500/20" />}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-op-muted font-mono">
            <span className="flex items-center gap-1 bg-amber-500/10 text-amber-700 dark:text-amber-300 px-2 py-1 rounded border border-amber-500/30">
              <Info className="w-3 h-3" /> Measured from server
            </span>
            <span>{history.length} probes</span>
            <span>{elapsed}</span>
          </div>
        </div>

        {/* ── Main Content ────────────────────────────────────────────── */}
        <div className="flex-1 space-y-6">

          <section className="glass-panel rounded-2xl p-5 flex flex-wrap gap-4 items-center text-sm">
            <h2 className="font-semibold">Probe SLO · last {history.length} samples</h2>
            <label>Success target (%) <input type="number" min="0.01" max="99.99" step="0.01" className="w-24 rounded border border-op-border bg-op-surface p-1" value={target} onChange={e => setTarget(e.target.value)} /></label>
            <label>Latency limit (ms) <input type="number" min="1" className="w-24 rounded border border-op-border bg-op-surface p-1" value={limit} onChange={e => setLimit(e.target.value)} /></label>
            {currentProjectId && (
              <>
                <button type="button" disabled={sloBusy} onClick={() => void saveProbeSlo()} className="rounded bg-op-accent px-3 py-1 text-xs font-semibold text-op-accent-fg disabled:opacity-50">
                  Save probe SLO
                </button>
                {savedSlo && history.length > 0 && (
                  <button type="button" disabled={sloBusy} onClick={() => void evaluateSavedSlo()} className="rounded border border-op-border px-3 py-1 text-xs font-semibold disabled:opacity-50">
                    Evaluate &amp; attribute
                  </button>
                )}
              </>
            )}
            {objective ? <span className={objective.burn > 1 ? 'text-rose-600 dark:text-rose-400' : 'text-op-sage'}>
              {objective.met.toFixed(2)}% successful within limit · {objective.missed} missed · {objective.burn.toFixed(2)}× budget burn
            </span> : history.length ? 'Enter a target between 0 and 100 and a positive latency limit.' : 'Start a probe to measure this session.'}
            {sloSaveStatus && <span role="status" className="text-xs text-op-muted">{sloSaveStatus}</span>}
            {savedSlo?.recentBreaches?.[0] && (
              <span className="text-xs text-rose-600 dark:text-rose-400">{savedSlo.recentBreaches[0].attributionSummary}</span>
            )}
          </section>

          {/* Row 1 — Core Stats */}
          <div className="grid grid-cols-1 @min-[660px]:grid-cols-3 gap-4">
            {[
              { label: 'Last Latency', val: last ? `${last.latency}ms` : '—', sub: latTrend ? (latTrend === 'up' ? 'Slowing down' : 'Getting faster') : 'Waiting...', color: 'text-op-accent', badge: liveBadge },
              { label: 'SSL Expiry', val: sslDays !== null ? `${sslDays} days` : '—', sub: sslDays === null ? 'Waiting for data' : sslDays < 30 ? 'Renew soon' : 'Valid', color: sslDays !== null && sslDays < 14 ? 'text-rose-600 dark:text-rose-400' : sslDays !== null && sslDays < 30 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400', badge: liveBadge },
              { label: 'Protocol', val: current?.httpVersion ?? '—', sub: current?.ipProtocol ?? '', color: 'text-violet-600 dark:text-violet-400', badge: liveBadge },
            ].map(c => (
              <div key={c.label} className="glass-panel rounded-2xl p-5 flex flex-col gap-2 shadow-sm transition-transform hover:-translate-y-1 duration-300">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] text-op-muted uppercase tracking-widest font-bold">{c.label}</span>
                  {c.badge}
                </div>
                <div className={`font-mono font-black text-3xl ${c.color} tracking-tight`}>{c.val}</div>
                <div className="text-[11px] text-op-muted font-medium">{c.sub}</div>
              </div>
            ))}
          </div>

          {/* Row 2 — Main Chart & Terminal */}
          <div className="grid grid-cols-1 @min-[900px]:grid-cols-3 gap-6">
            
            {/* Chart */}
            <Panel title="Response Time" subtitle="real-time latency" className="@min-[900px]:col-span-2">
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={history} margin={{ left: -15, right: 8, top: 4 }}>
                    <defs>
                      <linearGradient id="gLat" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%"  stopColor="var(--color-op-accent)" stopOpacity={0.2} />
                        <stop offset="95%" stopColor="var(--color-op-accent)" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-op-border)" vertical={false} />
                    <XAxis dataKey="time" stroke="var(--color-op-muted)" fontSize={10} tickLine={false} axisLine={false} interval="preserveStartEnd" />
                    <YAxis stroke="var(--color-op-muted)" fontSize={10} tickLine={false} axisLine={false} unit="ms" />
                    <RTooltip contentStyle={{ backgroundColor: 'var(--color-op-surface)', borderColor: 'var(--color-op-border)', borderRadius: 8, fontSize: 12, boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1)' }}
                      formatter={(v) => [`${v}ms`, 'Latency']} />
                    <Area type="monotone" dataKey="latency" stroke="var(--color-op-accent)" strokeWidth={2.5} fill="url(#gLat)" dot={false} activeDot={{ r: 5, fill: 'var(--color-op-accent)' }} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            {/* Terminal */}
            <div className="dashboard-console bg-slate-900 rounded-xl border border-slate-800 overflow-hidden flex flex-col shadow-lg h-[315px]">
              <div className="flex items-center gap-2 px-4 py-3 bg-slate-950 border-b border-slate-800">
                <span className="w-3 h-3 rounded-full bg-rose-500" />
                <span className="w-3 h-3 rounded-full bg-amber-500" />
                <span className="w-3 h-3 rounded-full bg-emerald-500" />
                <div className="flex-1 flex items-center justify-center gap-2">
                  <Terminal className="w-3.5 h-3.5 text-slate-500" />
                  <span className="text-[11px] text-slate-400 font-mono font-medium">opspilot-probe</span>
                </div>
              </div>
              <div className="flex-1 p-4 font-mono text-[11.5px] leading-relaxed overflow-y-auto space-y-1 scrollbar-thin scrollbar-thumb-slate-700">
                {logs.length === 0 ? (
                  <div className="text-slate-500">
                    <span className="text-emerald-500">$</span> Awaiting probe start...
                  </div>
                ) : logs.map((log, i) => (
                  <div key={i} className="flex gap-2.5 hover:bg-slate-800/50 px-1 rounded transition-colors">
                    <span className="text-slate-500 flex-shrink-0 select-none">{log.time}</span>
                    <span className={
                      log.type === 'error' ? 'text-rose-400' :
                      log.type === 'success' ? 'text-emerald-400' :
                      log.type === 'warn' ? 'text-amber-400' : 'text-slate-300'
                    }>{log.text}</span>
                  </div>
                ))}
                <div ref={logEndRef} />
              </div>
            </div>
          </div>

          {/* Row 3 — Phase Info */}
          <div className="grid grid-cols-1 @min-[570px]:grid-cols-2 @min-[900px]:grid-cols-3 gap-6">
            <Panel title="Network Phases" subtitle="stacked timeline" icon={<Layers className="w-4 h-4" />}>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={history.slice(-15)} margin={{ left: -15, right: 8 }} barSize={12}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-op-border)" vertical={false} />
                    <XAxis dataKey="time" stroke="var(--color-op-muted)" fontSize={11} tickLine={false} axisLine={false} />
                    <YAxis stroke="var(--color-op-muted)" fontSize={10} tickLine={false} axisLine={false} unit="ms" />
                    <RTooltip contentStyle={{ backgroundColor: 'var(--color-op-surface)', borderColor: 'var(--color-op-border)', borderRadius: 8, fontSize: 11 }}
                      formatter={(v, n) => [`${v}ms`, String(n)]} />
                    <Bar dataKey="dns"        stackId="a" fill="#F59E0B" name="DNS" />
                    <Bar dataKey="connect"    stackId="a" fill="#3B82F6" name="TCP" />
                    <Bar dataKey="tls"        stackId="a" fill="#8B5CF6" name="TLS" />
                    <Bar dataKey="processing" stackId="a" fill="#10B981" name="Processing" />
                    <Bar dataKey="transfer"   stackId="a" fill="#06B6D4" name="Transfer" radius={[4,4,0,0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Panel>

            <Panel title="Geo & Infrastructure" subtitle="location and server data" icon={<MapPin className="w-4 h-4" />}>
              {current?.geo ? (
                <div className="space-y-0.5">
                  <KV k="Location" v={`${current.geo.city}, ${current.geo.countryCode}`} badge={liveBadge} />
                  <KV k="ISP / Cloud" v={current.geo.isp} badge={liveBadge} />
                  <KV k="ASN" v={current.geo.as} badge={liveBadge} />
                  <KV k="Primary IP" v={current.geo.ip} badge={liveBadge} />
                  <KV k="IPv6 Active" v={current.ipv6Supported ? '✅ Yes' : '❌ No'} badge={liveBadge} />
                  <KV k="Edge CDN" v={current.headers?.cdn ?? 'None'} badge={liveBadge} />
                </div>
              ) : <div className="text-op-muted text-sm py-4 text-center">Data populated on probe</div>}
            </Panel>

            <Panel title="Security Profile" subtitle="encryption & headers" icon={<Shield className="w-4 h-4" />}>
              {current ? (
                <div className="space-y-0.5">
                  <div className="mb-3 px-1">
                    <div className="flex justify-between text-[11px] font-semibold text-op-muted mb-1">
                      <span>Header Security Score</span>
                      <span>{current.headers?.securityScore ?? 0}/7</span>
                    </div>
                    <SecurityBar score={current.headers?.securityScore ?? 0} max={7} />
                  </div>
                  <KV k="TLS Cipher" v={current.tlsCipher} badge={liveBadge} />
                  <KV k="Certificate" v={current.certIssuer?.split(',')[0]} badge={liveBadge} />
                  <KV k="HSTS Enforced" v={current.headers?.security?.hsts ? '✅ Yes' : '❌ No'} badge={liveBadge} />
                  <KV k="Content Security" v={current.headers?.security?.csp ? '✅ Yes' : '❌ No'} badge={liveBadge} />
                  <div className="border-t border-op-border my-2 pt-2"></div>
                </div>
              ) : <div className="text-op-muted text-sm py-4 text-center">Data populated on probe</div>}
            </Panel>

            <Panel title="Browser Rendering" subtitle="LCP, FID & Waterfall" icon={<Globe className="w-4 h-4" />}>
              {current?.browser && !current.browser.browserError ? (
                <div className="space-y-0.5">
                  <KV k="LCP (Largest Contentful Paint)" v={`${fmt(current.browser.lcp, 1)}ms`} badge={liveBadge} />
                  <KV k="First Paint" v={`${fmt(current.browser.firstPaint, 1)}ms`} badge={liveBadge} />
                  <KV k="Waterfall Requests" v={`${current.browser.waterfallCount} assets loaded`} badge={liveBadge} />
                  <KV k="Console Errors" v={current.browser.consoleErrors.length > 0 ? `⚠️ ${current.browser.consoleErrors.length} Errors` : '✅ Clean'} badge={liveBadge} />
                  {current.browser.consoleErrors.length > 0 && (
                    <div className="mt-2 p-2 dashboard-console bg-slate-900 text-rose-400 font-mono text-[9px] rounded h-16 overflow-y-auto">
                      {current.browser.consoleErrors.map((err, i) => (
                        <div key={i}>&gt; {err}</div>
                      ))}
                    </div>
                  )}
                </div>
              ) : <div className="text-op-muted text-sm py-4 text-center">{current?.browser?.browserError || 'Loading browser metrics...'}</div>}
            </Panel>

            <Panel title="DNS Routing Chain" subtitle="dnsjava trace" icon={<Layers className="w-4 h-4" />}>
              {current?.dnsChain ? (
                <div className="p-2 dashboard-console bg-slate-900 text-slate-300 font-mono text-[9px] rounded h-40 overflow-y-auto space-y-1">
                  {current.dnsChain.map((record, i) => (
                    <div key={i}>{record}</div>
                  ))}
                </div>
              ) : <div className="text-op-muted text-sm py-4 text-center">Resolving DNS chain...</div>}
            </Panel>

          </div>

        </div>
      </div>
    </SidebarLayout>
  );
};
