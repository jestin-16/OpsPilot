import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useNavigate, Link } from 'react-router-dom';
import { SidebarLayout } from '../components/SidebarLayout';
import { api, type Deployment, type DeploymentInsights, type LogEntry, type AiDiagnosisResponse } from '../services/api';
import { Badge } from '../components/Badge';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { Timeline } from '../components/Timeline';
import { ArrowLeft, RefreshCw, Terminal, Clock, Building2, ExternalLink, GitBranch, User, Sparkles, AlertTriangle, ShieldCheck, CheckCircle2, Cpu } from 'lucide-react';
import { DEPLOYMENT_SOURCE_LABEL, deployedBy, deploymentStatusVariant } from '../lib/deployments';

/** While GitHub is still reporting progress, refresh on this interval; finished deployments don't change. */
const IN_PROGRESS_REFRESH_MS = 10000;

export const DeploymentDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [deployment, setDeployment] = useState<Deployment | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [insights, setInsights] = useState<DeploymentInsights | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [diagnosing, setDiagnosing] = useState(false);
  const [diagnosis, setDiagnosis] = useState<AiDiagnosisResponse | null>(null);
  const [diagnosisError, setDiagnosisError] = useState<string | null>(null);

  const handleRunAiDiagnosis = async () => {
    if (!id) return;
    setDiagnosing(true);
    setDiagnosisError(null);
    try {
      const res = await api.queryAiAssistant({
        deploymentId: Number(id),
        prompt: `Diagnose deployment #${id}`
      });
      setDiagnosis(res);
    } catch (err: unknown) {
      console.error('Failed to run AI diagnosis', err);
      setDiagnosisError(err instanceof Error ? err.message : 'AI diagnosis request failed');
    } finally {
      setDiagnosing(false);
    }
  };

  const fetchDetail = useCallback(async (isRefresh = false) => {
    if (!id) return;
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const [depData, logsData, insightsData] = await Promise.all([
        api.getDeployment(Number(id)),
        api.getDeploymentLogs(Number(id)),
        Promise.resolve(api.getDeploymentInsights?.(Number(id))).catch(() => null),
      ]);
      setDeployment(depData);
      setLogs(logsData);
      setInsights(insightsData);
      setLoadError('');
    } catch (err) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      const msg = err instanceof Error ? err.message : '';
      if (status === 404 || /^not found$/i.test(msg.trim())) {
        setDeployment(null);
        setLoadError('');
      } else {
        setLoadError(msg || 'Failed to load deployment details.');
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [id]);

  useEffect(() => {
    fetchDetail();
  }, [fetchDetail]);

  const inProgress = deployment?.status === 'In progress';
  useEffect(() => {
    if (!inProgress) return;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchDetail(true);
    }, IN_PROGRESS_REFRESH_MS);
    return () => clearInterval(interval);
  }, [inProgress, fetchDetail]);

  if (loading && !refreshing) {
    return (
      <SidebarLayout>
        <div className="flex h-full items-center justify-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-op-accent"></div>
        </div>
      </SidebarLayout>
    );
  }

  if (!deployment) {
    return (
      <SidebarLayout>
        <div role={loadError ? 'alert' : undefined} className="p-8 text-center text-op-muted space-y-3">
          <p>{loadError || 'Deployment not found.'}</p>
          {loadError && (
            <Button variant="secondary" onClick={() => fetchDetail(false)}>Retry</Button>
          )}
        </div>
      </SidebarLayout>
    );
  }

  const notable = logs.filter(l => l.logLevel === 'ERROR' || l.logLevel === 'WARN').slice(-10).reverse();

  return (
    <SidebarLayout>
      <div className="p-8 max-w-[1400px] mx-auto space-y-8 animate-fade-in-up">

        {/* Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div className="flex items-center gap-4">
            <button type="button" aria-label="Back to deployments" onClick={() => navigate('/deployments')} className="p-2 hover:bg-op-raised rounded-lg text-op-muted transition-colors">
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div>
              <div className="flex items-center gap-3">
                <h1 className="text-2xl font-bold text-op-fg">Deployment #{deployment.id}</h1>
                <Badge variant={deploymentStatusVariant(deployment.status)}>{deployment.status}</Badge>
                <Badge variant={deployment.source === 'SIMULATED' ? 'neutral' : 'info'}>{DEPLOYMENT_SOURCE_LABEL[deployment.source]}</Badge>
              </div>
              <p className="text-sm font-medium text-op-subtle mt-1">
                Deployed by <span className="text-op-fg">{deployedBy(deployment)}</span> on {new Date(deployment.deployedAt).toLocaleString()}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Button
              variant="primary"
              onClick={handleRunAiDiagnosis}
              isLoading={diagnosing}
              className="bg-violet-600 hover:bg-violet-700 text-white border-none shadow-lg shadow-violet-900/20"
            >
              <Sparkles className="w-4 h-4 mr-2" /> Run AI Diagnosis
            </Button>
            {deployment.url && (
              <a href={deployment.url} target="_blank" rel="noreferrer"
                 className="inline-flex items-center rounded-lg border border-op-border px-4 py-2 text-sm font-semibold text-op-fg hover:bg-op-raised">
                <ExternalLink className="w-4 h-4 mr-2" /> Open
              </a>
            )}
            <Button variant="secondary" onClick={() => fetchDetail(true)} isLoading={refreshing}>
              <RefreshCw className={`w-4 h-4 mr-2 ${refreshing ? 'animate-spin' : ''}`} /> Refresh
            </Button>
          </div>
        </div>

        {/* Sovereign AI Diagnosis Card */}
        {diagnosing && (
          <Card className="border border-violet-500/40 bg-violet-950/20 animate-pulse p-6">
            <div className="flex items-center gap-3 text-violet-400">
              <Sparkles className="w-5 h-5 animate-spin" />
              <div className="space-y-1">
                <h4 className="text-sm font-semibold text-op-fg">OpsPilot Sovereign AI Engine Running</h4>
                <p className="text-xs text-op-muted">
                  Correlating telemetry within ±10 minutes of deployment #{deployment.id} and executing local diagnostic inference...
                </p>
              </div>
            </div>
          </Card>
        )}

        {diagnosis && (
          <Card className="border border-violet-500/30 bg-op-surface relative overflow-hidden shadow-2xl p-6 space-y-5 animate-fade-in-up">
            <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-violet-500 via-sky-400 to-violet-600" />
            
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-lg bg-violet-500/10 border border-violet-500/30 text-violet-400">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-op-fg">Sovereign AIOps Root-Cause Diagnosis</h3>
                    <Badge variant="info" className="bg-violet-950/60 text-violet-300 border-violet-700/50">
                      {diagnosis.engineModel || 'OpsPilot-AIOps-v1'}
                    </Badge>
                  </div>
                  <p className="text-xs text-op-muted mt-0.5">
                    Private on-premise inference · Zero data exfiltration
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {diagnosis.inferenceLatencyMs ? (
                  <span className="text-xs font-mono text-op-subtle px-2 py-1 bg-op-raised rounded border border-op-border flex items-center gap-1">
                    <Cpu className="w-3 h-3 text-op-accent" /> {diagnosis.inferenceLatencyMs}ms
                  </span>
                ) : null}
                <Badge variant={diagnosis.confidence.toLowerCase().includes('high') ? 'success' : 'warning'}>
                  {diagnosis.confidence}
                </Badge>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-violet-950/30 border border-violet-500/30 space-y-1">
              <span className="text-xs font-bold uppercase tracking-wider text-violet-400 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5" /> Identified Root Cause
              </span>
              <p className="text-sm font-semibold text-op-fg leading-relaxed">
                {diagnosis.rootCause}
              </p>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-bold text-op-muted uppercase tracking-wider">
                Impact & Telemetry Summary
              </span>
              <p className="text-sm text-op-fg/90 leading-relaxed bg-op-raised/40 p-3 rounded-lg border border-op-border/50">
                {diagnosis.summary}
              </p>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-bold text-op-muted uppercase tracking-wider flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-op-accent" /> Prescriptive Remediation Plan
              </span>
              <div className="grid grid-cols-1 gap-2">
                {diagnosis.suggestedRemediation.split('\n').filter(Boolean).map((step, idx) => (
                  <div key={idx} className="flex items-start gap-3 p-3 rounded-lg bg-op-raised/60 border border-op-border text-sm">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <span className="text-op-fg font-mono text-xs leading-relaxed">{step}</span>
                  </div>
                ))}
              </div>
            </div>
          </Card>
        )}

        {diagnosisError && (
          <Card className="border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-sm p-4">
            <p role="alert">Failed to run AI diagnosis: {diagnosisError}</p>
          </Card>
        )}

        {deployment.source === 'SIMULATED' && (
          <Card className="border border-amber-500/40 bg-amber-500/10 text-sm text-amber-800 dark:text-amber-300">
            This record was produced by the deployment simulator that has been removed; it does not describe a real deployment.
            Remove such records with <code className="font-mono">scripts/db/delete_simulated_deployments.sql</code>.
          </Card>
        )}

        {/* Overview Cards */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
          <Card className="flex flex-col gap-2">
            <span className="text-xs font-bold text-op-muted uppercase tracking-wider">Project</span>
            <div className="flex items-center gap-2 text-op-fg font-medium">
              <Building2 className="w-4 h-4 text-op-accent" />
              {deployment.projectName}
            </div>
          </Card>

          <Card className="flex flex-col gap-2">
            <span className="text-xs font-bold text-op-muted uppercase tracking-wider">Version</span>
            <div className="flex items-center gap-2 text-op-fg font-mono text-sm">
              <GitBranch className="w-4 h-4 text-op-accent" />
              <Badge>{deployment.version}</Badge>
            </div>
          </Card>

          <Card className="flex flex-col gap-2">
            <span className="text-xs font-bold text-op-muted uppercase tracking-wider">Environment</span>
            <div className="flex items-center gap-2 text-op-fg font-mono text-sm capitalize">
              {deployment.environment}
            </div>
          </Card>

          <Card className="flex flex-col gap-2">
            <span className="text-xs font-bold text-op-muted uppercase tracking-wider">Deployed by</span>
            <div className="flex items-center gap-2 text-op-fg font-medium">
              <User className="w-4 h-4 text-op-accent" />
              {deployedBy(deployment)}
              <Clock className="w-4 h-4 text-op-subtle ml-2" />
              <span className="text-sm text-op-muted">{new Date(deployment.deployedAt).toLocaleTimeString()}</span>
            </div>
          </Card>
        </div>

        {/* Release Intelligence: Linked Risk Check, Attributed SLO Breaches & Incidents */}
        {insights && (insights.riskCheck || insights.sloBreaches.length > 0 || insights.incidents.length > 0) && (
          <Card className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-op-fg">Release Intelligence</h3>
              <Link className="text-xs font-semibold underline text-op-accent" to={`/operations?project=${deployment.projectId}`}>
                Open Live Operations →
              </Link>
            </div>
            <div className="grid gap-4 md:grid-cols-3 text-xs">
              <div className="rounded-xl border border-op-border bg-op-raised/40 p-4 space-y-1">
                <span className="font-bold uppercase tracking-wider text-op-muted">Pre-deploy risk check</span>
                {insights.riskCheck ? (
                  <>
                    <p className="text-sm font-bold text-op-fg">{insights.riskCheck.level} · {insights.riskCheck.score}/100</p>
                    <p className="text-op-muted">{insights.riskCheck.strategy}</p>
                  </>
                ) : (
                  <p className="text-op-muted">No pre-deploy risk check linked to this release.</p>
                )}
              </div>

              <div className="rounded-xl border border-op-border bg-op-raised/40 p-4 space-y-1.5">
                <span className="font-bold uppercase tracking-wider text-op-muted">Attributed SLO breaches ({insights.sloBreaches.length})</span>
                {insights.sloBreaches.length === 0 ? (
                  <p className="text-op-muted">No SLO breaches attributed to this release.</p>
                ) : (
                  insights.sloBreaches.map(b => (
                    <div key={b.id} className="space-y-0.5">
                      <p className="font-semibold text-rose-500">{b.sloName} · {b.breachType} ({b.burnRate}× burn)</p>
                      <p className="text-op-muted">{b.attributionSummary}</p>
                    </div>
                  ))
                )}
              </div>

              <div className="rounded-xl border border-op-border bg-op-raised/40 p-4 space-y-1.5">
                <span className="font-bold uppercase tracking-wider text-op-muted">Linked incidents ({insights.incidents.length})</span>
                {insights.incidents.length === 0 ? (
                  <p className="text-op-muted">No incidents linked directly to this release.</p>
                ) : (
                  insights.incidents.map(inc => (
                    <Link key={inc.id} to={`/incidents?incident=${inc.id}&project=${deployment.projectId}`}
                      className="block font-semibold underline text-op-fg">
                      #{inc.id} {inc.title} · {inc.severity} ({inc.status})
                    </Link>
                  ))
                )}
              </div>
            </div>
          </Card>
        )}

        {/* Logs around the deployment */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 space-y-4">
            <h3 className="text-lg font-bold text-op-fg">Project logs around this deployment</h3>
            <p className="text-xs text-op-muted -mt-2">From 5 minutes before to 15 minutes after it was deployed.</p>
            <Card className="p-0 overflow-hidden bg-op-surface border-none shadow-xl">
              <div className="bg-op-raised px-4 py-3 flex items-center gap-2 border-b border-op-border">
                <Terminal className="w-4 h-4 text-op-muted" />
                <span className="text-sm font-semibold text-op-fg">Logs</span>
              </div>
              <div className="p-6 text-sm font-mono overflow-x-auto whitespace-pre-wrap max-h-[500px] overflow-y-auto leading-relaxed flex flex-col gap-1">
                {logs.length > 0 ? logs.map(l => (
                  <div key={l.logId} className="flex gap-4">
                    <span className="text-op-subtle shrink-0">{new Date(l.timestamp).toLocaleTimeString()}</span>
                    <span className="text-op-muted shrink-0">[{l.sourceService}]</span>
                    <span className={l.logLevel === 'ERROR' ? 'text-rose-700' : l.logLevel === 'WARN' ? 'text-amber-700' : 'text-op-muted'}>{l.message}</span>
                  </div>
                )) : <span className="text-op-subtle italic">No logs from this project around the deployment.</span>}
              </div>
            </Card>
          </div>

          <div className="space-y-4">
            <h3 className="text-lg font-bold text-op-fg">Errors and warnings</h3>
            <Card>
              {notable.length > 0 ? (
                <Timeline
                  events={notable.map(l => ({
                    id: l.logId,
                    title: `${l.logLevel} · ${l.sourceService}`,
                    description: l.message,
                    timestamp: new Date(l.timestamp).toLocaleString(),
                    status: l.logLevel === 'ERROR' ? 'error' : 'warning'
                  }))}
                />
              ) : (
                <p className="text-sm text-op-muted">None in this window.</p>
              )}
            </Card>
          </div>
        </div>

      </div>
    </SidebarLayout>
  );
};
