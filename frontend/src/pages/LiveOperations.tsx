import { RESOLVED_STATUSES, summarizeResources } from '../lib/dashboardUtils';
import { OperationalInsights } from '../components/OperationalInsights';
import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { SidebarLayout } from '../components/SidebarLayout';
import { useProject } from '../context/ProjectContext';
import {
  api,
  type LogEntry,
  type Deployment,
  type PlatformResource,
  type InfrastructureEvent,
  type Alert,
  type Incident,
} from '../services/api';
import {
  NOTIFICATION_RECENT_LIMIT,
  useRecentNotifications,
} from '../hooks/useNotifications';
import { Card } from '../components/Card';
import { Badge } from '../components/Badge';
import { deploymentStatusVariant } from '../lib/deployments';
import {
  Activity,
  Server,
  AlertCircle,
  AlertTriangle,
  Terminal,
  Rocket,
  Bell,
  Radio,
  Pause,
  Play,
  ArrowUpRight,
} from 'lucide-react';

type ConnectionStatus = 'PARTIAL' | 'LIVE' | 'RECONNECTING' | 'OFFLINE';

/** The live feed mixes log lines and infrastructure events; each names its level differently. */
const levelOf = (item: LogEntry | InfrastructureEvent): string | null | undefined =>
  'logLevel' in item ? item.logLevel : item.severity;

const liveStreamKey = (item: LogEntry | InfrastructureEvent): string =>
  'logId' in item ? `log-${item.logId}` : `evt-${item.id}`;

export const LiveOperations: React.FC = () => {
  const { currentProjectId } = useProject();
  const [connStatus, setConnStatus] = useState<ConnectionStatus>('RECONNECTING');
  const [pollingPaused, setPollingPaused] = useState(false);

  const [resources, setResources] = useState<PlatformResource[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [events, setEvents] = useState<InfrastructureEvent[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [dataFailures, setDataFailures] = useState<number | null>(null);

  const recentNotificationsQuery = useRecentNotifications(currentProjectId, {
    limit: NOTIFICATION_RECENT_LIMIT,
    enabled: !pollingPaused,
    refetchInterval: pollingPaused ? false : 5_000,
  });
  const notifications = useMemo(
    () => (recentNotificationsQuery.isError ? [] : (recentNotificationsQuery.data?.items ?? [])),
    [recentNotificationsQuery.isError, recentNotificationsQuery.data?.items],
  );

  const fetchSeqRef = useRef(0);

  const fetchAllData = useCallback(async (signal: AbortSignal) => {
    const seq = ++fetchSeqRef.current;
    let failures = 0;
    const unavailable = () => {
      failures++;
      return [];
    };
    try {
      const [
        resourcesData,
        logsData,
        eventsData,
        alertsData,
        incidentsData,
        deploymentsData,
      ] = await Promise.all([
        api.getResources().catch(unavailable),
        api.getLogs({ limit: 20 }).catch(unavailable),
        api.getEvents().catch(unavailable),
        api.getAlerts().catch(unavailable),
        api.getIncidents().catch(unavailable),
        api.getAllDeployments().catch(unavailable),
      ]);

      if (signal.aborted || seq !== fetchSeqRef.current) {
        return;
      }
      setResources(resourcesData);
      setLogs(logsData);
      setEvents(eventsData);
      setAlerts(alertsData);
      setIncidents(incidentsData);
      setDeployments(deploymentsData);
      setDataFailures(failures);
    } catch {
      if (!signal.aborted && seq === fetchSeqRef.current) {
        setDataFailures(6);
      }
    }
  }, []);

  useEffect(() => {
    if (dataFailures == null) return;
    const totalFailures = dataFailures + (recentNotificationsQuery.isError ? 1 : 0);
    setConnStatus(totalFailures === 7 ? 'OFFLINE' : totalFailures > 0 ? 'PARTIAL' : 'LIVE');
  }, [dataFailures, recentNotificationsQuery.isError]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;

    let fetching = false;
    async function refresh() {
      if (fetching || pollingPaused || document.hidden || controller.signal.aborted) return;
      fetching = true;
      try {
        await fetchAllData(controller.signal);
      } finally {
        fetching = false;
      }
    }

    async function poll() {
      await refresh();
      if (!controller.signal.aborted && !pollingPaused) {
        timer = setTimeout(poll, 5000);
      }
    }

    const handleVisibility = () => {
      if (!document.hidden && !pollingPaused && !controller.signal.aborted) {
        void refresh();
      }
    };

    void poll();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [fetchAllData, pollingPaused]);

  const { healthy: healthyCount, warning: warningCount, critical: criticalCount } = useMemo(
    () => summarizeResources(resources, resources), [resources]
  );

  const activeAlerts = useMemo(() => alerts.filter((a) => !RESOLVED_STATUSES.has(a.status.toUpperCase())), [alerts]);
  const activeIncidents = useMemo(
    () => incidents.filter((i) => !RESOLVED_STATUSES.has(i.status.toUpperCase())),
    [incidents]
  );

  const liveStream = useMemo(
    () =>
      [...logs, ...events].sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      ),
    [logs, events]
  );

  return (
    <SidebarLayout>
      <div className="dashboard-overview animate-fade-in-up">
        {/* Header */}
        <div className="flex flex-wrap justify-between items-center gap-4 border-b border-op-border pb-6">
          <div className="flex-[1_1_25rem]">
            <h1 className="text-3xl font-bold tracking-tight text-op-fg flex items-center gap-3">
              Live Operations{' '}
              <Radio
                className={`w-6 h-6 ${
                  connStatus === 'LIVE' && !pollingPaused
                    ? 'text-emerald-500 animate-pulse'
                    : 'text-op-muted'
                }`}
              />
            </h1>
            <p className="text-sm font-medium text-op-muted mt-2">
              Real-time command center for operational timeline, alert correlation, cost optimization, and SLO budgets.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setPollingPaused((p) => !p)}
              aria-pressed={pollingPaused}
              className="inline-flex items-center gap-1.5 rounded-lg border border-op-border bg-op-surface px-3 py-2 text-xs font-semibold text-op-fg hover:bg-op-raised transition-colors cursor-pointer"
            >
              {pollingPaused ? <Play className="w-3.5 h-3.5 text-emerald-500" /> : <Pause className="w-3.5 h-3.5 text-op-muted" />}
              <span>{pollingPaused ? 'Resume live stream' : 'Pause stream'}</span>
            </button>
            <div className="flex items-center gap-2.5 bg-op-surface px-3.5 py-2 rounded-lg border border-op-border">
              <span className="text-xs font-semibold text-op-muted">Status:</span>
              <Badge variant={pollingPaused ? 'neutral' : connStatus === 'LIVE' ? 'success' : connStatus === 'RECONNECTING' ? 'warning' : 'error'}>
                {pollingPaused ? 'PAUSED' : connStatus}
              </Badge>
            </div>
          </div>
        </div>

        <OperationalInsights
          data={{ resources, logs, events, alerts, incidents, deployments }}
          incomplete={pollingPaused || connStatus !== 'LIVE'}
        />

        <div className="grid grid-cols-1 @min-[930px]:grid-cols-12 gap-6">
          {/* Main Content Column */}
          <div className="@min-[930px]:col-span-8 space-y-6">
            {/* 1. Resource Health Overview */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <Card className="border-emerald-500/25 bg-emerald-500/10">
                <div className="flex items-center gap-3 mb-2">
                  <Server className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                  <h3 className="font-bold text-op-fg">Healthy</h3>
                </div>
                <p className="text-3xl font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
                  {healthyCount}
                </p>
              </Card>
              <Card className="border-amber-500/25 bg-amber-500/10">
                <div className="flex items-center gap-3 mb-2">
                  <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                  <h3 className="font-bold text-op-fg">Warning</h3>
                </div>
                <p className="text-3xl font-bold tabular-nums text-amber-700 dark:text-amber-300">
                  {warningCount}
                </p>
              </Card>
              <Card className="border-rose-500/25 bg-rose-500/10">
                <div className="flex items-center gap-3 mb-2">
                  <AlertCircle className="w-5 h-5 text-rose-600 dark:text-rose-400" />
                  <h3 className="font-bold text-op-fg">Critical</h3>
                </div>
                <p className="text-3xl font-bold tabular-nums text-rose-700 dark:text-rose-300">
                  {criticalCount}
                </p>
              </Card>
            </div>

            {/* 2 & 3. Live Logs and Events */}
            <Card className="overflow-hidden">
              <div className="flex justify-between items-center mb-4">
                <h3 className="text-lg font-bold text-op-fg flex items-center gap-2">
                  <Terminal className="w-5 h-5 text-op-sage" /> Live Logs &amp; Events
                </h3>
                <Badge variant={pollingPaused ? 'neutral' : 'info'}>
                  {pollingPaused ? 'Paused' : 'Live 5s'}
                </Badge>
              </div>
              <div className="bg-op-canvas rounded-lg p-4 h-[400px] overflow-y-auto font-mono text-sm space-y-2 border border-op-border">
                {liveStream.map((item) => {
                  const level = levelOf(item);
                  return (
                    <div key={liveStreamKey(item)} className="flex flex-wrap items-start gap-3 border-b border-op-border pb-2">
                      <span className="text-op-muted shrink-0 tabular-nums">
                        {new Date(item.timestamp).toLocaleTimeString()}
                      </span>
                      <span
                        className={`shrink-0 font-bold ${
                          level === 'ERROR' || level === 'CRITICAL'
                            ? 'text-rose-700 dark:text-rose-400'
                            : level === 'WARN' || level === 'WARNING'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        [{level || 'INFO'}]
                      </span>
                      <span className="min-w-0 flex-[1_1_12rem] text-op-fg break-all">
                        <span className="text-op-sage mr-2">
                          {('logLevel' in item ? item.sourceService : item.provider) || 'system'}:
                        </span>
                        {item.message}
                      </span>
                    </div>
                  );
                })}
                {liveStream.length === 0 && (
                  <div className="text-op-muted italic">Waiting for incoming logs...</div>
                )}
              </div>
            </Card>

            {/* 6. Recent Deployments */}
            <Card>
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold text-op-fg flex items-center gap-2">
                  <Rocket className="w-5 h-5 text-op-sage" /> Live Deployments
                </h3>
                <Link
                  to="/deployments"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-op-accent hover:underline"
                >
                  All releases <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>
              <div className="space-y-3">
                {deployments.slice(0, 5).map((d) => (
                  <Link
                    key={d.id}
                    to={`/deployments/${d.id}`}
                    className="flex justify-between items-center p-3 border border-op-border rounded-lg bg-op-raised/60 hover:bg-op-raised transition-colors"
                  >
                    <div className="flex flex-col min-w-0">
                      <span className="font-semibold text-sm text-op-fg truncate">
                        {d.projectName} - v{d.version}
                      </span>
                      <span className="text-xs text-op-muted">
                        {new Date(d.deployedAt).toLocaleDateString()} • {d.environment}
                      </span>
                    </div>
                    <Badge variant={deploymentStatusVariant(d.status)}>{d.status}</Badge>
                  </Link>
                ))}
                {deployments.length === 0 && (
                  <p className="text-sm text-op-muted">No recent deployments.</p>
                )}
              </div>
            </Card>
          </div>

          {/* Sidebar Column */}
          <div className="@min-[930px]:col-span-4 space-y-6">
            {/* 4. Active Alerts */}
            <Card>
              <h3 className="text-lg font-bold text-op-fg flex items-center gap-2 mb-4">
                <AlertTriangle className="w-5 h-5 text-amber-500" /> Active Alerts
                {activeAlerts.length > 0 && <Badge variant="warning">{activeAlerts.length}</Badge>}
              </h3>
              <div className="space-y-3 max-h-[250px] overflow-y-auto">
                {activeAlerts.map((a) => (
                  <div
                    key={a.id}
                    className="p-3 bg-amber-500/10 border border-amber-500/25 rounded-lg"
                  >
                    <p className="font-semibold text-sm text-op-fg">{a.eventType}</p>
                    <p className="text-xs text-op-muted mt-1">
                      {[a.service || a.resource || 'No resource', a.environment, a.severity]
                        .filter(Boolean)
                        .join(' • ')}
                    </p>
                  </div>
                ))}
                {activeAlerts.length === 0 && (
                  <p className="text-sm text-op-muted">No active alerts.</p>
                )}
              </div>
            </Card>

            {/* 5. Active Incidents */}
            <Card>
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold text-op-fg flex items-center gap-2">
                  <AlertCircle className="w-5 h-5 text-rose-500" /> Active Incidents
                  {activeIncidents.length > 0 && (
                    <Badge variant="error">{activeIncidents.length}</Badge>
                  )}
                </h3>
                <Link
                  to="/incidents"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-op-accent hover:underline"
                >
                  Triage <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>
              <div className="space-y-3 max-h-[250px] overflow-y-auto">
                {activeIncidents.map((i) => (
                  <Link
                    key={i.id}
                    to={i.project?.id ? `/incidents?incident=${i.id}&project=${i.project.id}` : `/incidents?incident=${i.id}`}
                    className="block p-3 bg-rose-500/10 border border-rose-500/25 rounded-lg hover:border-rose-500/50 transition-colors"
                  >
                    <p className="font-semibold text-sm text-op-fg">{i.title}</p>
                    <p className="text-xs text-op-muted mt-1">
                      {[
                        `Severity: ${i.severity}`,
                        i.environment,
                        i.blastRadius
                          ? `${i.blastRadius}${i.blastRadiusScore != null ? ` (${i.blastRadiusScore})` : ''}`
                          : null,
                        `Started: ${new Date(i.startedAt ?? i.createdAt).toLocaleTimeString()}`,
                      ]
                        .filter(Boolean)
                        .join(' • ')}
                    </p>
                  </Link>
                ))}
                {activeIncidents.length === 0 && (
                  <p className="text-sm text-op-muted">No active incidents.</p>
                )}
              </div>
            </Card>

            {/* 7. Notification Activity */}
            <Card>
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-bold text-op-fg flex items-center gap-2">
                  <Bell className="w-5 h-5 text-op-sage" /> Notifications
                </h3>
                <Link
                  to="/notifications"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-op-accent hover:underline"
                >
                  Inbox <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>
              <div className="space-y-4 max-h-[300px] overflow-y-auto">
                {notifications.slice(0, 10).map((n) => (
                  <div
                    key={n.notificationId}
                    className="flex gap-3 items-start border-b border-op-border pb-3 last:border-0"
                  >
                    <div className="mt-1">
                      {n.read ? (
                        <Activity className="w-4 h-4 text-op-muted" />
                      ) : (
                        <div className="w-2 h-2 mt-1 rounded-full bg-op-sage" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p
                        className={`text-sm ${
                          !n.read ? 'font-semibold text-op-fg' : 'text-op-muted'
                        }`}
                      >
                        {n.type}
                      </p>
                      <p className="text-xs text-op-muted mt-1 break-words">{n.message}</p>
                      <p className="text-[10px] text-op-subtle mt-1">
                        {new Date(n.createdAt).toLocaleTimeString()}
                      </p>
                    </div>
                  </div>
                ))}
                {notifications.length === 0 && (
                  <p className="text-sm text-op-muted">No notifications.</p>
                )}
              </div>
            </Card>
          </div>
        </div>
      </div>
    </SidebarLayout>
  );
};
